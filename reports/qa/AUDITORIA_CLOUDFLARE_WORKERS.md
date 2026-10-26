# Auditoria: hospedar a API da Cactos IDE no Cloudflare Workers

Data: 2026-10-26. Escopo: `services/api` (somente leitura; nada foi alterado, instalado, migrado ou publicado).

> **Aviso sobre números externos.** Limites e preços de Cloudflare/Render abaixo vêm do meu conhecimento prévio e **não foram reconfirmados nas páginas oficiais nesta auditoria** (sem consulta à web). Valores marcados com ≈ devem ser verificados em cloudflare.com/plans, developers.cloudflare.com/workers/platform/limits e render.com/pricing antes de decidir.

## 1. Resumo executivo

- **Hospedar integralmente em Workers não é possível sem reescrever a camada de dados e o servidor HTTP.** A API usa `node:sqlite` síncrono (78 chamadas `db.prepare/exec`), arquivo SQLite local com WAL, `node:http`, `readFileSync` e estado em memória. Nada disso existe no runtime Workers.
- O que é **reaproveitável**: toda a lógica de domínio (OAuth, Task Hub, cifra, hashing, normalizadores) é JavaScript puro com `fetch` e `node:crypto`, e os módulos `taskhub-*.mjs`, `oauth-profiles`, `download-grants`, `release-manifest` têm poucas dependências de Node.
- **Recomendação:** **Render (serviço web pago com disco persistente) agora**, mantendo o código intacto; tratar Workers + D1 como projeto futuro separado, só se houver motivo (escala/latência global/custo).

## 2. Inventário da API

| Item | Situação |
|---|---|
| Framework | **Nenhum**: `node:http` `createServer` com roteamento manual por `path`/`method`, em um único `src/server.mjs` (3 873 linhas) + 9 módulos auxiliares (≈ 830 linhas) |
| Dependências npm | **Zero** (`package.json` sem `dependencies`); exige Node ≥ 24 |
| Banco | **SQLite via `node:sqlite` (`DatabaseSync`)**, arquivo em `CACTOS_API_DATABASE` (padrão `./data/cactos.sqlite3`), `PRAGMA journal_mode=WAL`, `foreign_keys=ON`. 14 tabelas: users, sessions, one_time_tokens, telemetry_events, download_grants, admin_actions, admin_mfa_attempts, release_drafts, oauth_accounts, consent_records, oauth_states, desktop_oauth_states, desktop_auth_codes, taskhub_connections, taskhub_oauth_states. Migração de colunas inline via `PRAGMA table_info` + `ALTER TABLE`; migração SQL manual `migrations/001_admin_mfa_individual.sql` |
| Autenticação | E-mail/senha com **scrypt** (`scryptSync`, ≈ 29 ms de CPU por verificação, medido nesta máquina); sessão por cookie + Bearer (desktop), 30 dias com expiração por inatividade/absoluta, heartbeat; verificação de e-mail, reset de senha (tokens de uso único com hash SHA-256); MFA TOTP para admin (HMAC-SHA1) com cifra AES-256-GCM e códigos de recuperação; limite de tentativas de login |
| OAuth de identidade | Google e GitHub (login Cactos), com `state`, PKCE e fluxo desktop com troca de código (`desktop_auth_codes`) |
| Task Hub | OAuth GitHub (PKCE novo), Trello, Notion, Linear, Jira; tokens **cifrados em repouso** com AES-256-GCM (`CACTOS_TASKHUB_TOKEN_KEY`); sync e ações via `fetch` aos provedores; endpoints de fluxo (`/oauth/flows/:id`) |
| Webhooks | **Somente saída**: entrega de e-mail para `CACTOS_EMAIL_WEBHOOK_URL`. **Não há webhooks de entrada** |
| Downloads/updates | Gateway de download com grant atômico e **proxy em streaming** (`Readable.fromWeb` + `pipeline`) do artefato; manifestos lidos de **arquivo local** (`readFileSync`) via `CACTOS_RELEASE_MANIFEST`/`CACTOS_UPDATER_MANIFEST` |
| Admin | métricas, saúde, usuários, sessões, auditoria, MFA, rascunhos de release |
| Endpoints | ≈ 41 rotas (`/api/health`, `/api/legal/versions`, `/api/auth/*`, `/api/taskhub/*`, `/api/events`, `/api/updates`, `/api/downloads*`, `/api/admin/*`) |
| Estado em memória | `createRateLimiter` usa `Map` por processo (HTTP e tentativas de login) |
| Segredos/env | ≈ 40 variáveis (client id/secret de Google, GitHub, Trello, Notion, Linear, Jira; chaves de cifra do Task Hub e MFA; admin bootstrap) |
| Testes | 64 testes `node --test` (integração sobe o processo real com SQLite temporário) |

## 3. Compatibilidade com Cloudflare Workers

Legenda: ✅ funciona como está · ⚠️ adaptação · ❌ não funciona

| Componente | Estado | Detalhe |
|---|---|---|
| Servidor `node:http` / `createServer` | ❌ | Precisa virar `export default { fetch(request, env, ctx) }`. O roteamento manual é portável, mas todo o tratamento `request/response` (cookies, headers, corpo, `response.end`) muda para `Request/Response` |
| `node:sqlite` síncrono, arquivo local, WAL | ❌ | Não há sistema de arquivos gravável nem SQLite embarcado. Alternativas: **D1** (SQLite gerenciado, API **assíncrona**) ou Durable Objects com SQLite |
| 78 chamadas `db.prepare/exec` síncronas | ❌ | Cada uma passa a `await`; funções que as chamam viram `async` em cascata |
| Transações (`BEGIN IMMEDIATE`, grant atômico, códigos de recuperação MFA) | ⚠️ | D1 não oferece transações interativas; só `batch()` atômico ou `UPDATE ... WHERE` condicional. Exige redesenho dos trechos atômicos (3 pontos principais) |
| `PRAGMA table_info` + `ALTER TABLE` no boot | ❌ | Migrações devem ser feitas por `wrangler d1 migrations`, não no start |
| `node:crypto` (`createHash`, `createHmac`, AES-GCM, `randomBytes`, `timingSafeEqual`) | ⚠️ | Disponível com a flag `nodejs_compat` (ou migrar para Web Crypto, assíncrono) |
| `scryptSync` (senha) | ⚠️/❌ | Suportado com `nodejs_compat`, mas ≈ 29 ms de CPU por login. No plano **gratuito (≈ 10 ms de CPU/requisição)** estoura; exige plano pago ou trocar para algoritmo de menor custo/PBKDF2 (**invalida hashes existentes** ou exige re-hash gradual) |
| Streaming de download (`Readable.fromWeb`, `pipeline`) | ⚠️ | Em Workers basta `return new Response(upstream.body, ...)`: mais simples, porém precisa reescrever. Sem limite de tempo de banda; contabiliza requisição |
| `readFileSync` dos manifestos | ❌ | Mover para variável de ambiente, KV, R2 ou ativo estático empacotado |
| Rate limiter em `Map` | ❌ | Cada isolate tem seu próprio mapa e eles são efêmeros: limite ineficaz. Precisa de Durable Object, KV ou a regra nativa de rate limiting da Cloudflare |
| `fetch` aos provedores OAuth/GraphQL | ✅ | Nativo. Atenção ao limite de subrequisições por invocação |
| `AbortSignal.timeout`, `URL`, `URLSearchParams`, `randomUUID` | ✅ | Suportados |
| `process.env.*` | ⚠️ | Vira `env.*` (bindings/secrets) passado ao handler; hoje é lido em escopo de módulo |
| Cookies (`Set-Cookie`, Secure/SameSite) | ⚠️ | Manual com `Headers`; comportamento replicável |
| Saída de e-mail por webhook | ✅ | `fetch` |
| Cifra de tokens do Task Hub | ⚠️ | Mesma chave e formato AES-GCM funcionam via `nodejs_compat`; dados atuais seriam migrados como estão |
| Testes de integração (sobem `node server.mjs`) | ❌ | Reescrever para `wrangler dev`/`vitest-pool-workers` |

### Limites relevantes (≈, a confirmar)

| Recurso | Workers Free | Workers Paid (≈ US$ 5/mês) |
|---|---|---|
| Requisições | ≈ 100 mil/dia | ≈ 10 mi/mês incluídas, depois ≈ US$ 0,30/mi |
| CPU por requisição | ≈ 10 ms | padrão 30 s, configurável até minutos |
| Memória | ≈ 128 MB | ≈ 128 MB |
| Subrequisições `fetch` por requisição | ≈ 50 | ≈ 1 000 |
| D1 armazenamento | ≈ 5 GB total | maior, cobrado por GB |
| D1 leituras/escritas de linhas | ≈ 5 mi lidas/dia, ≈ 100 mil escritas/dia | cotas maiores, cobradas por excedente |

Consequência: o plano gratuito **não comporta o login com scrypt** (CPU) e é apertado para `telemetry_events` (cada evento é uma escrita). Produção real exigiria o plano pago.

## 4. Reaproveitamento sem reescrever

- **Reaproveitável como está (≈ 25–30%):** `taskhub-oauth.mjs`, `taskhub-linear.mjs`, `taskhub-trello.mjs`, `taskhub-jira.mjs`, `taskhub-actions.mjs`, `oauth-profiles.mjs`, `release-manifest.mjs` (exceto leitura de arquivo), `download-grants.mjs` (lógica) e a maior parte das funções puras de `server.mjs` (PKCE, cifra, TOTP, normalização).
- **Precisa reescrever:** a casca HTTP (roteador/cookies/CORS/CSP/headers), toda a camada de acesso a dados (78 pontos + esquema + migrações), rate limiting, leitura de manifestos, configuração por `env`, e os testes de integração.
- **Conclusão:** não dá para "só mudar o deploy". É uma **migração de plataforma** com risco concentrado em auth/sessões/MFA (sensíveis).

## 5. Alternativas

### A) Migração integral para Workers (+ D1)
- **Custo estimado:** Workers Paid ≈ US$ 5/mês + D1 incluso nas cotas iniciais → **≈ US$ 5/mês** para o volume esperado de um produto em fase inicial (quase sempre dentro das cotas).
- **Esforço:** alto — reescrita da camada de dados e do servidor, redesenho de transações, rate limit (Durable Object/KV), manifestos (KV/R2/estático), novo pipeline de testes. Ordem de grandeza: **2–4 semanas** de uma pessoa, com migração de dados do SQLite atual para D1.
- **Riscos:** regressões em autenticação/MFA/sessões; atomicidade de grants e códigos de recuperação; re-hash de senhas se trocar o algoritmo; latência de D1 por consulta em cascata (várias consultas por requisição, hoje síncronas e locais); limites de subrequisição; mudança de modelo de testes; *lock-in*.
- **Vantagens:** escala global, sem servidor para manter, sem dormência, cache de borda.

### B) Arquitetura híbrida
- **Desenho possível:** Worker na frente cuidando de rotas **sem estado** (`/api/health`, `/api/legal/versions`, `/api/updates`, parte de `/api/downloads` com cache de borda e rate limiting nativo) e **proxy** das demais para a API no Render.
- **Custo:** Render (item C) + Workers Free/Paid → **≈ US$ 7–12/mês**.
- **Esforço:** médio-baixo (um Worker fino), sem tocar na API.
- **Riscos:** duas superfícies de deploy e de segurança (cookies/CORS/IP real nos limites de taxa), saltos extras de rede, ganho pequeno enquanto o tráfego for baixo. O dado e a autenticação continuam no Render, então **não elimina o servidor**.
- **Vantagens:** caminho incremental; protege/cacheia downloads e updates; permite migrar rota a rota depois.

### C) Hospedagem tradicional no Render
- **Compatibilidade:** a API roda **sem alterações** (Node 24, sem dependências), com `CACTOS_API_HOST=0.0.0.0` e `PORT`/`CACTOS_API_PORT`. SQLite precisa de **disco persistente**.
- **Custo estimado (≈):** serviço web *Starter* ≈ US$ 7/mês + disco persistente ≈ US$ 0,25/GB/mês (1 GB suficiente) → **≈ US$ 7–8/mês**. O plano gratuito **não serve**: hiberna após ociosidade (cold start de dezenas de segundos para login/OAuth) e **não tem disco persistente** (perderia o banco a cada deploy).
- **Esforço:** baixo — Blueprint/`render.yaml` ou configuração manual, variáveis de ambiente, domínio e TLS (gerenciados), rotina de backup do arquivo SQLite.
- **Riscos:** **instância única** (SQLite com um escritor; sem escala horizontal; deploys causam breve indisponibilidade com disco anexado); backup é responsabilidade nossa (cópia consistente com `VACUUM INTO`/snapshots do disco); região única.
- **Vantagens:** zero reescrita, testes e comportamento idênticos aos atuais, menor risco de segurança.

## 6. Comparação

| Critério | A) Workers integral | B) Híbrida | C) Render |
|---|---|---|---|
| Reescrita | Grande | Pequena (só o Worker) | Nenhuma |
| Tempo até produção | semanas | dias | horas–1 dia |
| Custo mensal (≈) | US$ 5 | US$ 7–12 | US$ 7–8 |
| Risco de regressão em auth/MFA | **Alto** | Baixo | Mínimo |
| Escala horizontal | Excelente | Parcial | Limitada (1 instância/SQLite) |
| Cold start | Praticamente nulo | Nulo na borda | Nenhum no plano pago |
| Backup/DR | D1 (Time Travel) | Render | Manual (disco) |
| Lock-in | Alto | Médio | Baixo |
| Reaproveita testes atuais | Não | Sim | Sim |

## 7. Pontos de atenção de segurança (independentes da escolha)

- Chaves de cifra (`CACTOS_TASKHUB_TOKEN_KEY`, MFA) e client secrets devem existir só como *secrets* da plataforma; perder a chave do Task Hub invalida todos os tokens cifrados.
- Em qualquer proxy (Render atrás de CDN, ou Worker na frente), o limitador de taxa precisa usar o IP real (`CF-Connecting-IP`/`X-Forwarded-For` confiável); hoje o código assume conexão direta.
- Cookies `Secure` dependem de HTTPS fim a fim; CORS (`CACTOS_ALLOWED_ORIGINS`) precisa listar os domínios finais do app, do site e do desktop (`tauri://localhost`).
- Callbacks OAuth (`*_REDIRECT_URI`) precisam apontar para o domínio final; trocar de host exige atualizar todos os apps OAuth.

## 8. Recomendação

1. **Curto prazo: opção C (Render Starter + disco persistente)**, sem mudanças no código. É a única que preserva o comportamento validado (64 testes, auth, MFA, OAuth) com custo e risco mínimos. Antes do go-live: backup periódico do SQLite fora do disco, `CACTOS_API_HOST=0.0.0.0`, domínio próprio, cookies Secure e verificação do IP real no rate limit.
2. **Médio prazo, opcional: opção B**, adicionando um Worker apenas para cache/limite de `updates` e `downloads`, se o tráfego justificar.
3. **Opção A só como projeto planejado**, se surgir necessidade de escala global ou de eliminar servidor. Pré-requisitos sugeridos: isolar a camada de dados atrás de uma interface assíncrona (feita ainda em Node/SQLite, com os mesmos testes) — assim a troca para D1 vira uma implementação de interface, não uma reescrita geral.

**Não é recomendado** o plano gratuito de Workers para esta API: o hashing scrypt (≈ 29 ms) excede o orçamento de CPU, e a telemetria consumiria a cota de escrita.

## 9. Pendências para decidir

- Confirmar preços e limites vigentes nas páginas oficiais (seção "Aviso").
- Volume esperado: usuários ativos, eventos/dia, tamanho do banco.
- Exigência de região/latência global e de disponibilidade (SLA).
- Estratégia de backup/restauração e RPO/RTO aceitáveis.
