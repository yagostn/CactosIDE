# Relatório — Staging Heroku da Cactos IDE (2026-10-28)

Ambiente: `cactos-ide-api-staging` — https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com (Heroku-24, região `us`, Postgres Essential-0, dyno Basic).
**Nada foi promovido a produção. Nenhum commit, push ou deploy foi feito nesta rodada.** O código novo (abaixo) está só no repositório local; o que roda no Heroku continua sendo o deploy anterior.

## 1. Auditoria da configuração (sem segredos)

| Item | Estado |
|---|---|
| Dyno `web` | Basic, 1 instância, `up` |
| Add-on | `heroku-postgresql:essential-0`, 1 GB, status Available, PG 18.4 |
| Variáveis definidas | `NODE_ENV=production`, `CACTOS_TRUST_PROXY`, `CACTOS_ALLOWED_ORIGINS` (`tauri://localhost`, `http://tauri.localhost`), `CACTOS_WEB_BASE_URL`, `CACTOS_TASKHUB_TOKEN_KEY`, `CACTOS_ADMIN_MFA_ENCRYPTION_KEY`, `DATABASE_URL` (somente nomes e tamanhos foram conferidos) |
| Segredos | As duas chaves de criptografia foram trocadas por chaves novas logo após um vazamento acidental no terminal da sessão (antes de existir qualquer dado). |
| Não definidas | bootstrap admin, OAuth (Google/GitHub e Task Hub), e-mail, manifestos de release |
| Saúde | `/api/health` 200; rota admin sem login 401; origem estranha sem `Access-Control-Allow-Origin` |

## 2. Bootstrap administrativo

Achado de segurança no código original: a cada subida, se já existisse uma conta com o e-mail do bootstrap, ela era **promovida a admin e marcada como verificada**. Quem se cadastrasse com esse e-mail antes do primeiro boot viraria administrador.

Correção (`server.mjs`, `bootstrapAdmin`): a conta existente **não é alterada** (nem papel, nem senha, nem verificação) e o servidor registra um aviso; a promoção exige `CACTOS_BOOTSTRAP_ADMIN_PROMOTE_EXISTING=true`. Contas criadas pelo bootstrap nunca têm a senha redefinida em reinícios e não duplicam. Coberto por teste com reinícios reais (SQLite e Postgres).

## 3. Backups

Manual `b001` concluído (35 KB) e agendamento diário às 03:00 (America/Sao_Paulo) aceito pelo Essential-0. O Heroku informa que a proteção contínua já está ativa. Nenhuma restauração/cópia foi feita (ver `docs/deployment/HEROKU.md` para restaurar com segurança).

## 4. E-mail (Resend)

Antes: só havia webhook genérico. Agora `src/email.mjs` suporta **Resend** (`POST https://api.resend.com/emails`, `Authorization: Bearer`), ativado só com `CACTOS_RESEND_API_KEY` **e** `CACTOS_EMAIL_FROM`; tem precedência sobre o webhook. A chave não vai para logs nem para mensagens de erro; o corpo de erro do provedor não é repassado. Testado com servidor Resend falso (cadastro → e-mail → link realmente verifica a conta).

Para ligar: (1) criar conta no Resend, (2) verificar o domínio de envio (SPF/DKIM), (3) criar uma API key só de envio, (4) `heroku config:set CACTOS_RESEND_API_KEY=… CACTOS_EMAIL_FROM="Cactos <no-reply@seudominio>" -a cactos-ide-api-staging`, (5) apontar `CACTOS_WEB_BASE_URL` para o site que serve `/verify` e `/reset-password` (hoje `apps/web` não está hospedado em lugar nenhum; sem isso o link do e-mail não abre).

## 5. OAuth (GitHub e Google) — callbacks

Base: `https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com`

| Uso | Callback a cadastrar no provedor | Variáveis |
|---|---|---|
| Login Google | `<base>/api/auth/oauth/callback/google` | `CACTOS_GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI` |
| Login GitHub | `<base>/api/auth/oauth/callback/github` | `CACTOS_GITHUB_CLIENT_ID/SECRET/REDIRECT_URI` |
| Task Hub GitHub | `<base>/api/taskhub/oauth/callback/github` | `CACTOS_TASKHUB_GITHUB_CLIENT_ID/SECRET/REDIRECT_URI` (+ `_SCOPE`) |
| Task Hub Trello / Notion / Linear / Jira | `<base>/api/taskhub/oauth/callback/<provedor>` | `CACTOS_TRELLO_*`, `CACTOS_NOTION_*`, `CACTOS_TASKHUB_LINEAR_*`, `CACTOS_TASKHUB_JIRA_*` |

O `REDIRECT_URI` de cada variável deve ser **idêntico** ao cadastrado. O login pelo navegador do desktop usa um callback de loopback local (`http://127.0.0.1:<porta>/cactos/oauth/callback`) que **não** se cadastra no provedor: o provedor volta para a API, que redireciona ao loopback com um código de uso único. Observação do GitHub: um OAuth App aceita um único callback; use dois apps (login e Task Hub) ou cadastre `<base>/api/` como callback do app e mantenha os `REDIRECT_URI` como subcaminhos. Nenhuma credencial foi criada e nenhuma integração está marcada como conectada.

## 6. Desktop → API de staging

Criado `apps/desktop/.env.local` (ignorado pelo git, sem segredos) com `VITE_CACTOS_API_URL` apontando para o staging e `VITE_REQUIRE_CACTOS_AUTH=false`. Reinicie o `tauri dev` para valer. A CSP do app já permite `https:`.

**Pendente de deploy:** no `tauri dev` a origem é `http://localhost:1420`, que não é uma origem "desktop". Adicionei `CACTOS_DESKTOP_EXTRA_ORIGINS` (código novo) e, depois do deploy, é preciso `heroku config:set CACTOS_DESKTOP_EXTRA_ORIGINS=http://localhost:1420 -a cactos-ide-api-staging`. Sem isso o login pelo `tauri dev` não recebe o token Bearer. O app instalado (`tauri://localhost`) já funciona.

## 7. Autenticação desktop ↔ API

Revisado: login com `x-cactos-client: desktop` devolve o token Bearer (guardado no chaveiro do sistema), cookie `HttpOnly; SameSite=Lax; Secure` para o web, OAuth pelo navegador com PKCE + `state` (conferido no cliente e no servidor) e troca de código de uso único. Testado ponta a ponta com um GitHub falso: callback de loopback inválido é recusado, `state` vale uma vez, o código de troca vale uma vez **mesmo em 4 requisições paralelas**, e a conta nasce com e-mail verificado.

## 8. Testes

`pnpm api:test` → **SQLite: 78/78** e **Postgres (mesma suíte de integração, PGlite): 20 passam + 1 pulado de propósito** (migração manual do MFA só existe no SQLite). Cobrem: cadastro, login, MFA, OAuth (login e Task Hub), sessões, downloads/updater, bootstrap com reinícios, e-mail Resend, CORS, rate limit e cabeçalhos.

Concorrência (Postgres e SQLite): 30 cadastros simultâneos com o mesmo e-mail → 1 conta, nenhum 5xx; 6 logins simultâneos → 6 sessões e logout revoga só a sua; token de verificação/recuperação só vale uma vez sob 6 requisições; rajada de 30 códigos MFA errados testa no máximo 5; o mesmo TOTP usado por 6 sessões ao mesmo tempo vale uma vez.

## 9. Erros, CORS, rate limit e tokens

- **Regressão minha encontrada e corrigida:** ao converter a API para async, uma função anônima do login por OAuth deixou de ser aguardada (conta nova via OAuth falharia). Corrigido e coberto pelo teste de OAuth.
- **Garantias que o SQLite síncrono dava de graça e foram refeitas no banco:** número da tentativa de MFA agora vem atomicamente da instrução (`RETURNING`), TOTP só avança se o contador for maior (anti-replay), tokens de uso único são consumidos com `UPDATE … WHERE consumed_at IS NULL`, cadastro duplicado vira 409 (UNIQUE) e não 500.
- Cabeçalhos: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, HSTS em produção. Erros não vazam texto do provedor nem segredos; falhas de e-mail/OAuth viram códigos genéricos. CORS só ecoa origens listadas ou desktop; sem wildcard com credenciais. Rate limit por IP real atrás do proxy (`CACTOS_TRUST_PROXY`).
- O adaptador do Postgres trata `error` do pool (sem derrubar o processo) e repete uma vez as leituras quando a conexão é derrubada.
- Limitação honesta: um teste de cadastro simultâneo apresentou 1 falha intermitente (`ECONNRESET` da conexão do PGlite) em ~15 execuções; depois do endurecimento do adaptador passou 4/4. O limitador por janela de 1 minuto também pode, raramente, falhar o teste de 429 se a execução cruzar a virada do minuto (já era assim).

## 10. Funcionalidades

**Prontas (no código local):** API em Postgres/SQLite, bootstrap seguro, Resend, CORS de desenvolvimento, concorrência endurecida, testes nos dois bancos, backups agendados, `.env.local` do desktop.
**No Heroku agora:** o deploy anterior (sem as correções acima).
**Pendentes:** deploy das correções; criar credenciais OAuth e e-mail; hospedar `apps/web` (links de verificação/recuperação); admin de bootstrap; manifestos de release/updater; testes de OAuth ponta a ponta de Trello/Notion/Linear/Jira/Google com servidores falsos.

## Variáveis que você precisa configurar

`CACTOS_BOOTSTRAP_ADMIN_EMAIL`, `CACTOS_BOOTSTRAP_ADMIN_PASSWORD`; `CACTOS_RESEND_API_KEY`, `CACTOS_EMAIL_FROM`; `CACTOS_WEB_BASE_URL` (site real); `CACTOS_GOOGLE_*`, `CACTOS_GITHUB_*`, `CACTOS_TASKHUB_GITHUB_*` (e Trello/Notion/Linear/Jira quando for usar); `CACTOS_DESKTOP_EXTRA_ORIGINS=http://localhost:1420`; `CACTOS_RELEASE_MANIFEST`/`CACTOS_UPDATER_MANIFEST` quando houver release.

## Bloqueios para produção

1. Deploy e validação das correções de segurança acima (hoje só locais).
2. E-mail transacional real e site (`apps/web`) hospedado para os links.
3. OAuth de login com credenciais reais e teste manual de ponta a ponta no desktop instalado.
4. Admin com MFA cadastrado no primeiro acesso (obrigatório em produção).
5. Plano de banco: Essential-0 é adequado a staging; para produção avaliar plano com ponto de restauração e monitoramento, e testar uma restauração.
6. Domínio próprio/URL estável (o `herokuapp.com` com sufixo muda se o app for recriado) e política de rollback.
7. Teste de concorrência com um Postgres de múltiplas conexões (o PGlite tem uma só).
