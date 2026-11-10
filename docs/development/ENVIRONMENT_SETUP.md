# Ambientes de desenvolvimento da Cactos IDE

Tudo aqui foi conferido no código real do monorepo. Nenhum valor secreto aparece neste documento.

## 1. O que existe de verdade
| Parte | Pasta | Framework | Variáveis de ambiente | Porta de desenvolvimento |
|---|---|---|---|---|
| Desktop | `apps/desktop` | Tauri 2 + React + **Vite** | `import.meta.env.VITE_*` (frontend); `option_env!` só em tempo de **compilação** (Rust) | Vite **1420** (janela Tauri) |
| Landing + **console administrativo** | `apps/web` | **Vite** (SPA, sem Next.js) | `import.meta.env.VITE_*` | **5173** (ou 5174/5175 se ocupada) |
| API | `services/api` | Node.js puro (`node:http`) | `process.env` (sem dotenv próprio; o executor lê o `.env`) | **8787** (`CACTOS_API_PORT`) — não é 3000 |
- **Não existe `apps/admin`.** O console administrativo é a rota `/admin` da landing (`apps/web`); o desktop não tem nenhuma tela administrativa. As permissões são validadas na API (`/api/admin/*` exige papel `admin` e, em produção, MFA).
- Pacote compartilhado: `packages/shared-types` (só tipos; sem variáveis).

## 2. Comandos (todos em Node: funcionam no macOS, Windows e Linux)
| Quero | Comando | Observação |
|---|---|---|
| Criar os arquivos de ambiente que faltam | `pnpm env:init` | Nunca sobrescreve; gera chaves de criptografia **locais** aleatórias (não exibe) |
| Validar a configuração | `pnpm env:check` | Offline; `--target desktop\|web\|api`, `--mode local\|staging`; não imprime segredos |
| API com SQLite (padrão) | `pnpm dev:api:sqlite` | Banco em `services/api/data/` |
| API com PostgreSQL local | `pnpm dev:api:postgres` | Exige `DATABASE_URL` **local**; recusa banco remoto/Heroku |
| Desktop + API local | `pnpm dev:desktop:local` | Injeta `VITE_CACTOS_API_URL=http://127.0.0.1:<porta real>` |
| Desktop + staging | `pnpm dev:desktop:staging` | Injeta a URL do Heroku Staging |
| Landing/admin + API local | `pnpm dev:web:local` | Landing em `http://localhost:5173` e admin em `/admin` |
| Landing/admin + staging | `pnpm dev:web:staging` | |
| Testes da API (SQLite + Postgres) | `pnpm api:test` | |
| Testes do desktop / lint | `pnpm test` / `pnpm lint` | |
| Testes dos scripts de ambiente | `pnpm env:test` | |
Não existem `dev:admin:*`: seria o mesmo app. Use `dev:web:*` e abra `/admin`.

O valor injetado por `dev:*` tem **prioridade** sobre o `.env.local` (regra do Vite: variáveis já definidas no processo não são sobrescritas pelos arquivos), então você não precisa editar arquivos para alternar entre staging e local.

## 3. Instalação
```bash
pnpm install
pnpm env:init        # cria apps/desktop/.env.local, apps/web/.env.local, services/api/.env (só o que falta)
pnpm env:check
```
Pré-requisitos do desktop: Rust (`rust-toolchain.toml`) e as dependências do Tauri 2 para o seu sistema. Node ≥ 24 para a API.

## 4. Primeiro uso local (SQLite)
Terminal 1: `pnpm dev:api:sqlite` → API em `http://127.0.0.1:8787`.
Terminal 2: `pnpm dev:desktop:local` (ou `pnpm dev:web:local`).
Para ter um usuário sem e-mail: em `services/api/.env` defina `CACTOS_BOOTSTRAP_ADMIN_EMAIL` e `CACTOS_BOOTSTRAP_ADMIN_PASSWORD` (≥ 8 caracteres) e reinicie a API. O admin nasce verificado e **nunca** tem a senha redefinida em reinícios; uma conta já existente com o mesmo e-mail **não** é promovida (exceto com `CACTOS_BOOTSTRAP_ADMIN_PROMOTE_EXISTING=true`).

## 5. PostgreSQL local
Instale o PostgreSQL pelo gerenciador do seu sistema (ou Docker), crie um banco vazio e defina em `services/api/.env`:
```
DATABASE_URL=postgres://USUARIO:SENHA@127.0.0.1:5432/cactos_dev
```
Depois `pnpm dev:api:postgres`. O esquema é criado na subida (`CREATE … IF NOT EXISTS`). **Nunca** use a `DATABASE_URL` do Heroku: o executor e o `env:check` recusam hosts remotos/Heroku. O desktop e a landing **nunca** falam com o banco; só com a API.

## 6. Heroku Staging
`https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com` — banco Heroku Postgres acessado **somente pela API**. Configuração do servidor fica no Heroku (`heroku config -a cactos-ide-api-staging`), não em arquivos locais. Para usar o staging no desktop/landing: `pnpm dev:desktop:staging` / `pnpm dev:web:staging`. Deploy da API é um passo separado e manual (`services/api/scripts/deploy-heroku.sh`), nunca feito pelos scripts de desenvolvimento.

## 7. OAuth (nomes exatos das variáveis, em `services/api/.env`)
| Fluxo | Variáveis | Callback **local** (porta real da API) | Callback **staging** |
|---|---|---|---|
| Google (login) | `CACTOS_GOOGLE_CLIENT_ID`, `_CLIENT_SECRET`, `_REDIRECT_URI` | `http://127.0.0.1:8787/api/auth/oauth/callback/google` | `<staging>/api/auth/oauth/callback/google` |
| GitHub (login) | `CACTOS_GITHUB_CLIENT_ID`, `_CLIENT_SECRET`, `_REDIRECT_URI` | `http://127.0.0.1:8787/api/auth/oauth/callback/github` | `<staging>/api/auth/oauth/callback/github` |
| GitHub (Task Hub) | `CACTOS_TASKHUB_GITHUB_CLIENT_ID`, `_CLIENT_SECRET`, `_REDIRECT_URI` (+ `_SCOPE`) | `http://127.0.0.1:8787/api/taskhub/oauth/callback/github` | `<staging>/api/taskhub/oauth/callback/github` |
| Trello / Notion / Linear / Jira (Task Hub) | `CACTOS_TRELLO_*`, `CACTOS_NOTION_*`, `CACTOS_TASKHUB_LINEAR_*`, `CACTOS_TASKHUB_JIRA_*` | `…/api/taskhub/oauth/callback/<provedor>` | idem |
Regras: (a) se mudar `CACTOS_API_PORT`, troque a porta nos callbacks **e** no provedor; (b) o login do GitHub e o Task Hub usam **dois OAuth Apps distintos** (um app aceita um só callback) — o `env:check` acusa Client ID/Secret repetidos; (c) o Task Hub guarda tokens cifrados com `CACTOS_TASKHUB_TOKEN_KEY` e é independente da sessão de login; (d) com ID+secret definidos e sem `REDIRECT_URI`, `dev:api:*` deriva o callback local e **avisa** qual cadastrar no provedor.

**Google (local):** Google Cloud Console → Credenciais → ID do cliente OAuth (Aplicativo da Web) → em "URIs de redirecionamento autorizados" adicione `http://127.0.0.1:8787/api/auth/oauth/callback/google`. Use um cliente **só de desenvolvimento** (não copie o secret do Heroku). Em modo de teste, adicione seu e-mail em "Usuários de teste".
**GitHub (local):** Settings → Developer settings → OAuth Apps → New OAuth App, callback `http://127.0.0.1:8787/api/auth/oauth/callback/github`. Para o Task Hub local, outro app com `http://127.0.0.1:8787/api/taskhub/oauth/callback/github`.
O login pelo desktop usa o navegador padrão e volta por um callback de loopback aleatório (não se cadastra no provedor).

## 8. E-mail (Resend)
Variáveis reais: `CACTOS_RESEND_API_KEY` (secreta) **e** `CACTOS_EMAIL_FROM` (`Nome <email@dominio-verificado>`) — juntas. Alternativa: webhook (`CACTOS_EMAIL_WEBHOOK_URL`, `CACTOS_EMAIL_WEBHOOK_TOKEN`). Os links dos e-mails usam `CACTOS_WEB_BASE_URL` (`/verify`, `/reset-password`). **Limitação:** a landing ainda não está hospedada; no staging o link não abre uma página. Em desenvolvimento deixe e-mail vazio (nada é enviado) e crie o admin pelo bootstrap. Os testes automatizados nunca enviam e-mail real (servidor Resend falso).

## 9. Inventário das variáveis
**Pública** = vai para o código entregue ao usuário. **Secreta** = nunca em `VITE_*`, nunca em Git, nunca em logs.

### 9.1 Desktop (`apps/desktop/.env.local`) e Landing (`apps/web/.env.local`) — Vite
| Variável | App | Finalidade | Obrig. | Tipo | Padrão | Exemplo seguro |
|---|---|---|---|---|---|---|
| `VITE_CACTOS_API_URL` | desktop, web | Origem da API (autenticação, integrações) | Sim no desktop e no desenvolvimento web; a landing publicada usa proxy de mesma origem | Pública | (vazio no dev → login desativado) | `http://127.0.0.1:8787` |
| `VITE_REQUIRE_CACTOS_AUTH` | desktop | `true` exige login em dev (builds de produção sempre exigem) | Não | Pública | `false` | `false` |
| `VITE_CACTOS_TERMS_URL`, `VITE_CACTOS_PRIVACY_URL` | desktop | Links legais | Não | Pública | vazio | `https://…/terms` |
| `VITE_CACTOS_RELEASES_URL` | desktop | Canal de releases | Não | Pública | vazio | `https://…/releases` |
| `VITE_CACTOS_WHATSAPP_URL` | web | Atendimento (só `wa.me`/`api.whatsapp.com`) | Não | Pública | vazio | `https://wa.me/55…` |

### 9.2 API (`services/api/.env` ou ambiente do Heroku)
| Variável | Finalidade | Obrig. | Tipo | Padrão |
|---|---|---|---|---|
| `NODE_ENV` | `production` ativa cookies Secure, MFA obrigatório e HSTS | Não | — | desenvolvimento |
| `CACTOS_API_HOST` | Interface de escuta | Não | — | `127.0.0.1` (`0.0.0.0` se houver `PORT`) |
| `CACTOS_API_PORT` / `PORT` | Porta (`PORT` = Heroku) | Não | — | **8787** |
| `CACTOS_API_DATABASE` | Arquivo SQLite | Não | — | `./data/cactos.sqlite3` |
| `DATABASE_URL` | PostgreSQL (tem prioridade sobre SQLite) | Só p/ Postgres | **Secreta** | vazio |
| `CACTOS_DB_POOL_MAX` | Pool do Postgres | Não | — | 8 |
| `CACTOS_ALLOWED_ORIGINS` | CORS do navegador (lista; sem `*`) | Não | — | `http://localhost:5173` |
| `CACTOS_DESKTOP_EXTRA_ORIGINS` | Origens tratadas como desktop (ex.: `http://localhost:1420`) | Não | — | vazio |
| `CACTOS_TRUST_PROXY` | Usa o IP de `X-Forwarded-For` (Heroku) | Não | — | `false` |
| `CACTOS_WEB_BASE_URL` | Base dos links de e-mail e do retorno OAuth web | Não | — | `http://localhost:5173` |
| `CACTOS_RESEND_API_KEY` | Envio de e-mail (Resend) | Não (com `FROM`) | **Secreta** | vazio |
| `CACTOS_EMAIL_FROM` | Remetente | Com a chave | — | vazio |
| `CACTOS_EMAIL_WEBHOOK_URL`, `CACTOS_EMAIL_WEBHOOK_TOKEN` | E-mail por webhook | Não | token **Secreta** | vazio |
| `CACTOS_TASKHUB_TOKEN_KEY` | Cifra os tokens do Task Hub (32 bytes) | Para Task Hub | **Secreta** | vazio |
| `CACTOS_ADMIN_MFA_ENCRYPTION_KEY` | Cifra segredos MFA (32 bytes) | Para MFA/produção | **Secreta** | vazio |
| `CACTOS_ADMIN_MFA_REQUIRED` | Exige MFA do admin (sempre em produção) | Não | — | `false` |
| `CACTOS_BOOTSTRAP_ADMIN_EMAIL`, `CACTOS_BOOTSTRAP_ADMIN_PASSWORD` | Admin inicial | Não | senha **Secreta** | vazio |
| `CACTOS_BOOTSTRAP_ADMIN_PROMOTE_EXISTING` | Promove conta existente (cuidado) | Não | — | `false` |
| `CACTOS_{GOOGLE,GITHUB,TASKHUB_GITHUB,TRELLO,NOTION,TASKHUB_LINEAR,TASKHUB_JIRA}_{CLIENT_ID,CLIENT_SECRET,REDIRECT_URI}` | OAuth (ver §7) | Não | secret **Secreta** | vazio |
| `CACTOS_TASKHUB_GITHUB_SCOPE`, `CACTOS_TRELLO_SCOPE`, `CACTOS_TASKHUB_LINEAR_SCOPE`, `CACTOS_NOTION_API_VERSION`, `CACTOS_TASKHUB_JIRA_WRITE_ENABLED` | Ajustes finos das integrações | Não | — | padrões do código |
| `CACTOS_RELEASE_MANIFEST`, `CACTOS_UPDATER_MANIFEST` | Manifestos de downloads/updater | Não | — | vazio (downloads desativados) |
| `CACTOS_TEST_*` | Só testes (`NODE_ENV=test`) | — | — | — |

### 9.3 Build, release e QA (não fazem parte do desenvolvimento diário)
Variables públicas do CI: `CACTOS_API_URL`, `CACTOS_PUBLIC_RELEASE_REPO`, `CACTOS_UPDATER_PUBLIC_KEY` e `CACTOS_UPDATER_ENDPOINT` (as duas últimas entram no bundle em compilação). Secrets do CI: `TAURI_SIGNING_PRIVATE_KEY[_PASSWORD]` e, quando usados, `APPLE_*` e `WINDOWS_CERTIFICATE*`. `CACTOS_QA_DATA_STORE` e `CACTOS_QA_PROJECT_ROOT` servem aos builds de QA; `CACTOS_MCP_HOME` é caminho dos MCPs em runtime. O desktop em runtime também lê `HOME`, `USERPROFILE`, `APPDATA`, `PATH`, `SHELL`, `COMSPEC`, `CODEX_HOME` do sistema.

## 10. Segurança
- `.gitignore` ignora `.env` e `.env.*` (exceto `.env.example`). Nenhum `.env` real está rastreado (conferido por `pnpm env:check`, que **não** altera o Git).
- `VITE_*` é público: o `env:check` falha se achar nome/valor de segredo, URL com senha ou `DATABASE_URL` no desktop/web.
- Não copie segredos do Heroku para o computador. Em desenvolvimento use credenciais próprias.
- Há um `.env.local` na **raiz** do monorepo: nenhuma aplicação o lê. Se tiver senha de admin, mova para `services/api/.env`.

## 11. Testes
```bash
pnpm api:test          # SQLite (99) + PostgreSQL via PGlite (integração completa)
pnpm env:test          # validador e executores de ambiente (15)
pnpm test && pnpm lint # desktop (Vitest, ESLint)
pnpm web:build         # landing/admin (tsc + vite)
cd apps/desktop/src-tauri && cargo fmt --check && cargo clippy --lib --all-targets -- -D warnings && cargo test --lib
```

## 12. Solução de problemas
| Sintoma | Causa provável | Solução |
|---|---|---|
| "A API local não respondeu" | API não está rodando ou porta diferente | `pnpm dev:api:sqlite`; confira `CACTOS_API_PORT` |
| Login do desktop não recebe token em `tauri dev` | Origem `http://localhost:1420` não é "desktop" | `CACTOS_DESKTOP_EXTRA_ORIGINS=http://localhost:1420` (o `dev:api:*` já define) |
| Navegador bloqueia por CORS | Porta/origem da landing fora de `CACTOS_ALLOWED_ORIGINS` | O executor usa 5173–5175; a API local aceita as três |
| Porta 5173 ocupada | Outro processo (ex.: túnel SSH) | O executor usa 5174/5175 sozinho |
| "oauth_not_configured" | Provedor sem credenciais no `.env` da API | Defina ID/secret/redirect (§7); o aviso é intencional, nada é simulado |
| `redirect_uri_mismatch` | Callback diferente do cadastrado no provedor | Igualar exatamente, incluindo a porta |
| `env:check` acusa `DATABASE_URL` remota | Banco do Heroku no ambiente local | Use SQLite ou Postgres local |
| E-mail de verificação não chega | Sem Resend/landing | Crie o admin via bootstrap (§4) |
