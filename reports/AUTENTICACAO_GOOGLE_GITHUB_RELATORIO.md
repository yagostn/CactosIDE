# Autenticação com Google e GitHub — relatório (2026-10-28)

Implementado **somente no código local**. Nada foi feito deploy, commit ou push; o staging continua com a versão anterior. Nenhuma credencial foi criada ou alterada, e as variáveis `CACTOS_TASKHUB_GITHUB_*` não foram tocadas.

## Fase 1 — Auditoria (o que existia e as lacunas)

Existia: login/cadastro por e-mail e senha, sessões (cookie `HttpOnly` web, token Bearer no desktop, guardado no chaveiro), MFA administrativo, OAuth Google/GitHub com `state` + PKCE do lado do provedor, retorno ao desktop por callback de loopback com código de uso único, OAuth do Task Hub (separado).

Lacunas encontradas e corrigidas:
| # | Lacuna | Risco |
|---|---|---|
| 1 | Login por e-mail igual **vinculava automaticamente** a conta existente e a marcava como verificada | Tomada de conta (inclusive de admin) e pré-sequestro de e-mail |
| 2 | Google usava `userinfo`; o ID token não era validado (assinatura, `iss`, `aud`, `exp`, `nonce`) | Aceitar identidade não verificada |
| 3 | Retorno ao desktop não era preso à instância que iniciou o login | Código interceptado trocado por outra instância |
| 4 | `state` web não era preso ao navegador | Login CSRF (vítima entra na conta do atacante) |
| 5 | Usuário cancelava no provedor e o desktop ficava esperando o tempo esgotar | UX |
| 6 | Sem vincular/desvincular provedor, sem lista de métodos, sem "sair de todos" | Funcionalidade pedida |
| 7 | Dados do provedor (login, avatar) não eram guardados; GitHub pedia `read:user` sem necessidade | Escopo acima do mínimo |
| 8 | Callbacks simultâneos da mesma identidade podiam falhar (UNIQUE) | Concorrência |
| 9 | Sem rate limit próprio do OAuth; sem checagem de origem em ações com cookie | Abuso/CSRF |

Esquema: já havia `users`, `oauth_accounts` (`UNIQUE(provider, subject)`), `sessions`, `oauth_states`, `desktop_oauth_states`, `desktop_auth_codes`, `one_time_tokens`, `consent_records`. **Nenhuma tabela duplicada** foi criada; só colunas aditivas (`ADD COLUMN IF NOT EXISTS`, idempotentes, sem apagar nada): `users.password_set`, `users.avatar_url`; `oauth_accounts.login/display_name/avatar_url/email_verified/last_login_at`; `nonce`, `link_user_id`, `binding_hash`, `desktop_challenge` nas tabelas de tentativa. Linhas antigas ficam com padrões seguros.

## Fase 2 — O que foi implementado

**API (`services/api`)**
- **Entrar/criar com Google e GitHub pelo mesmo fluxo:** identidade nova com e-mail livre cria a conta (verificada, sem senha); identidade já vinculada entra na conta vinculada. A identidade é o **ID estável do provedor** (`sub` do Google, `id` do GitHub), não o e-mail.
- **Google OIDC completo** (`src/oidc.mjs`): assinatura RS256 via JWKS do Google, `iss`, `aud`/`azp`, `exp`/`iat`, `nonce`, `sub`, `email_verified`; chaves em cache com nova busca se a chave for desconhecida.
- **GitHub:** escopo mínimo `user:email`; e-mail só se verificado (API oficial de e-mails); guarda login e avatar. Tokens dos provedores são descartados, nunca armazenados.
- **Sem vínculo automático por e-mail:** e-mail igual a conta verificada → recusa com `account_exists` (entre pelo método original e vincule nas configurações). Conta **não verificada** com o mesmo e-mail (possível pré-sequestro): quem prova o e-mail pelo provedor assume a conta; a senha cadastrada por terceiros é invalidada e as sessões revogadas.
- **Vincular/desvincular** (`POST /api/auth/oauth/link/start`, `GET /api/auth/identities`, `DELETE /api/auth/identities/:provider`): exige sessão com menos de 15 min, o callback só vale na mesma sessão, uma identidade só pode estar em uma conta (`identity_in_use`), um provedor por conta, e **o último método de acesso não pode ser removido** (`last_method`).
- **Web:** `state` + cookie de vínculo `HttpOnly` por navegador (anti login-CSRF), nenhum `returnTo` controlado pelo usuário (sem open redirect), URL de callback sempre vinda da configuração do servidor.
- **Desktop:** PKCE próprio do app (`codeChallenge` no início, `codeVerifier` na troca). Verificador errado não consome o código; troca é atômica (só 1 vence em paralelo). Cancelamento ou erro voltam ao app como `error=<motivo>` no loopback (validado: só `127.0.0.1`/`localhost` + caminho fixo). Nenhum token vai em URL.
- **Sessões:** logout, `logout-all` (todos os dispositivos), revogação; CSRF por checagem de `Origin` em ações com cookie; rate limit próprio do OAuth (30/min/IP); eventos de auditoria `auth.oauth.login/link/unlink` e log de recusas sem segredos.
- **Concorrência:** criação de conta+vínculo em transação, UNIQUE tratado com reaproveitamento do vencedor.

**Desktop:** `auth-client.ts` (PKCE, mensagens de erro em pt-BR por motivo, cancelamento), `AuthGate.tsx` (botões desabilitados e "Aguardando o navegador…" durante o login), listener Rust do loopback (`lib.rs`) aceita `error`. Os botões Google/GitHub já existiam e foram mantidos.

**Landing (`apps/web`):** "Sua conta" lista os métodos (senha, Google, GitHub) com Vincular/Desvincular, "Sair de todos os dispositivos", mensagens em pt-BR para cada motivo de retorno e botões com estado de carregamento. O console administrativo **já é web** (`/admin`) e continua lá.

**Separação do console administrativo (documentada):** o desktop não contém nenhuma tela administrativa; os endpoints `/api/admin/*` seguem exigindo papel `admin` (+ MFA em produção) no servidor. Conta criada por Google/GitHub nasce sempre `user` e nunca assume a conta do admin (teste cobre). O admin entra na IDE como qualquer usuário. Não foi feita reformulação do console.

## Fase 3 — Testes realmente executados
| Verificação | Resultado |
|---|---|
| `pnpm api:test` — SQLite | **99/99** |
| `pnpm api:test` — PostgreSQL (suíte de integração, PGlite) | **30 passam, 1 pulado de propósito** (migração manual do MFA do SQLite); repetido 3× sem falhas |
| `pnpm api:check` | ok |
| Desktop: `tsc -b`, `eslint --max-warnings 0`, Vitest | **0 erros, 0 avisos, 791/791** |
| Desktop: `vite build` | ok |
| Rust: `cargo fmt --check`, `clippy -D warnings`, `cargo test --lib` | **ok, 238 passam** |
| Landing: `pnpm web:build` (tsc + vite) | ok |

Cobertura do seu checklist (provedores FALSOS só nos testes): cadastro e login com Google e com GitHub; conta nova e existente; e-mail duplicado; vinculação; tentativa de assumir conta (admin, conta verificada, identidade de outro usuário, callback sem a sessão, sessão antiga); `state` inválido/reutilizado/expirado; ID token com nonce/aud/emissor/expiração/assinatura errados; OAuth cancelado (web e desktop); PKCE desktop (sem verificador, verificador errado, reutilização, 5 trocas paralelas); sessão desktop (Bearer) e web (cookie); logout e revogação; concorrência (8 callbacks simultâneos da mesma identidade → 1 conta); provedor fora do ar → erro claro e API de pé; rate limit; CSRF; Task Hub independente (clientes GitHub distintos, sem criar conexão); permissões administrativas. **Não executado:** login real com Google/GitHub e fluxo Tauri com janela nativa (exigem credenciais e interação sua).

## Variáveis a configurar no Heroku (nomes exatos do código)
| Para | Variáveis |
|---|---|
| Google (login) | `CACTOS_GOOGLE_CLIENT_ID`, `CACTOS_GOOGLE_CLIENT_SECRET`, `CACTOS_GOOGLE_REDIRECT_URI` |
| GitHub (login) | `CACTOS_GITHUB_CLIENT_ID`, `CACTOS_GITHUB_CLIENT_SECRET`, `CACTOS_GITHUB_REDIRECT_URI` |
| Já existentes (não alterar) | `CACTOS_TASKHUB_GITHUB_*`, `CACTOS_TASKHUB_TOKEN_KEY`, `CACTOS_ADMIN_MFA_ENCRYPTION_KEY`, `CACTOS_DESKTOP_EXTRA_ORIGINS` |
| Web | `CACTOS_WEB_BASE_URL` = site que receberá `/?oauth=success|error|linked` (hoje aponta para a própria API) |
```
heroku config:set -a cactos-ide-api-staging \
  CACTOS_GOOGLE_REDIRECT_URI=https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/auth/oauth/callback/google \
  CACTOS_GITHUB_REDIRECT_URI=https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/auth/oauth/callback/github
# ID e secret: defina você, sem colar no chat:  heroku config:set -a cactos-ide-api-staging CACTOS_GOOGLE_CLIENT_ID="..." CACTOS_GOOGLE_CLIENT_SECRET="..."
```

## Passo a passo — Google
1. Google Cloud Console → crie/selecione um projeto → **APIs e serviços → Tela de permissão OAuth**: tipo **Externo**, nome "Cactos IDE", e-mail de suporte, domínios se houver. Escopos: apenas `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile` (não sensíveis). Em modo "Teste", adicione seus e-mails em **Usuários de teste**; para o público geral, publique o app depois.
2. **Credenciais → Criar credenciais → ID do cliente OAuth** → tipo **Aplicativo da Web**.
3. **URIs de redirecionamento autorizados** (exatos): `https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/auth/oauth/callback/google`
4. Copie o **ID do cliente** e o **Segredo** para as variáveis acima (o segredo fica só no servidor).

## Passo a passo — GitHub (login da conta; separado do Task Hub)
1. GitHub → Settings → Developer settings → **OAuth Apps → New OAuth App** (crie **um app novo**; o do Task Hub não deve ser reutilizado).
2. Homepage: a URL da landing (ou a da API no staging). **Authorization callback URL** (exata): `https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/auth/oauth/callback/github`
3. Gere o **Client secret**. O app pede só o escopo `user:email` em tempo de execução.
4. Defina `CACTOS_GITHUB_CLIENT_ID` e `CACTOS_GITHUB_CLIENT_SECRET`.

## URLs de callback
- Google: `<API>/api/auth/oauth/callback/google` · GitHub (login): `<API>/api/auth/oauth/callback/github` · GitHub (Task Hub, já configurado): `<API>/api/taskhub/oauth/callback/github`
- Desktop: `http://127.0.0.1:<porta aleatória>/cactos/oauth/callback` — **não** se cadastra no provedor (o provedor volta para a API, que redireciona ao loopback).

## Pendências para validação real
1. Criar os dois apps OAuth e definir as variáveis; **autorizar o deploy** (a lógica nova só roda depois dele).
2. Testar no desktop (`tauri dev` com `.env.local`): Google e GitHub, cancelar no navegador, conta existente com o mesmo e-mail (deve explicar o que fazer).
3. Hospedar a landing e apontar `CACTOS_WEB_BASE_URL`; testar vincular/desvincular na web.
4. Configurar o Resend (verificação de e-mail e recuperação de senha).

## Riscos e limitações
- **Compatibilidade:** desktops já instalados sem o PKCE novo não conseguem concluir login social contra a API nova (staging; atualize o app junto com o deploy).
- **Cookies entre domínios:** a landing e a API em domínios diferentes (ex.: `herokuapp.com`) dependem de cookies de terceiros, que navegadores vêm bloqueando. Para produção, use domínios do mesmo site (`www.` e `api.` no mesmo domínio) — importante para o fluxo web e o vínculo.
- Conta criada só por provedor não tem senha: para criar uma, use "Esqueci minha senha" (exige e-mail configurado). Sem isso, não é possível desvincular o único provedor (comportamento intencional).
- A recuperação de conta pré-sequestrada exige que o provedor confirme o e-mail; se o dono nunca usar o login social, a conta não verificada continua existindo como antes.
- O PGlite tem uma única conexão: a concorrência foi validada pela lógica SQL (UNIQUE, transação, `RETURNING`), não por paralelismo real do servidor Postgres.
- Revisão de segurança por terceiros e teste com credenciais reais ainda não ocorreram.
