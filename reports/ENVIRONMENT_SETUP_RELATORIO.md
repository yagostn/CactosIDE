# Padronização de ambientes — relatório (2026-10-28)

Sem deploy, commit ou push. Nenhum `.env` existente foi alterado (mtimes conferidos), nenhum `.env` foi criado, nenhuma credencial foi lida de volta, copiada ou exibida, e nenhum dado do staging foi tocado. Guia completo: `docs/development/ENVIRONMENT_SETUP.md`.

## Auditoria (fatos do repositório)
- Apps reais: `apps/desktop` (Tauri 2 + **Vite**), `apps/web` (**Vite SPA**; contém a landing **e** o console admin em `/admin`), `services/api` (Node puro), `packages/shared-types`. **Não existe `apps/admin`** — não criei um app fictício; o desktop não tem console administrativo.
- Variáveis: frontends usam `import.meta.env.VITE_*`; a API usa `process.env` (e `env.*` em `db.mjs`/`email.mjs`), sem dotenv; o Rust só lê variáveis na **compilação** (`option_env!`). `VITE_CACTOS_API_URL` é de fato a variável consumida por desktop e web.
- **Porta real da API: 8787** (`CACTOS_API_PORT`; não 3000). Vite: desktop 1420, landing 5173.
- Git: nenhum `.env` real rastreado; `.gitignore` já ignora `.env`/`.env.*` e permite `.env.example`.
- **Achado:** existe um `.env.local` na **raiz** (criado por você, 11:20) que **nenhuma aplicação lê**; contém `CACTOS_BOOTSTRAP_ADMIN_PASSWORD` (senha em arquivo órfão). Preservado; o `env:check` avisa para movê-lo para `services/api/.env`.
- Inconsistências: nenhuma variável renomeada. `.env.example` da API só não listava `PORT` e `CACTOS_DB_POOL_MAX` (adicionados). Os exemplos do desktop/web não documentavam `VITE_CACTOS_TERMS_URL/PRIVACY_URL/RELEASES_URL` (adicionados).

## Entregas
1. **Inventário completo** de variáveis (nome, app, finalidade, obrigatoriedade, pública/secreta, padrão, exemplo): §9 do guia (frontends, API, build/release/QA).
2. **`.env.example` organizados** (desktop, web, API) só com variáveis que existem no código e sem segredos (teste automatizado garante). API local agora aceita as origens 5173–5175 e `http://localhost:1420`.
3. **Configuração local preservada**: `apps/desktop/.env.local` e `apps/web/.env.local` (staging) intactos; `services/api/.env` **não** foi criado (use `pnpm env:init`).
4. **Scripts** (Node puro → macOS/Windows/Linux): `dev:desktop:staging|local`, `dev:web:staging|local`, `dev:api:sqlite|postgres`, `env:check`, `env:init`, `env:test`. `services/api` `dev` passou a usar o executor (SQLite + `.env`); o antigo ficou como `dev:raw`. O valor injetado tem prioridade sobre o `.env.local`, então alternar não exige editar arquivos.
5. **Validador `pnpm env:check`** (offline, pt-BR, sem imprimir valores): segredos/`DATABASE_URL` em `VITE_*`/frontend, URLs e `http` fora de localhost, URL×modo e porta local, formato das chaves de 32 bytes, callbacks OAuth (caminho exato, grupo incompleto, porta), Apps do GitHub **distintos**, banco remoto/Heroku em dev, CORS sem `*`, Resend (chave+remetente), bootstrap, arquivos `.env` rastreados pelo Git.
6. **Segurança do executor:** recusa `DATABASE_URL` remota/Heroku; `sqlite` ignora `DATABASE_URL`; variável vazia não apaga padrão; escolhe a 1ª porta livre entre 5173–5175 (a 5173 está ocupada aqui por um processo `ssh` seu, que não toquei); deriva o callback OAuth local **somente** se ID+secret existirem, e avisa qual cadastrar no provedor.

## Testes realmente executados
| Verificação | Resultado |
|---|---|
| `pnpm env:test` (validador, `env:init`, executor em dry-run, recusa de banco do Heroku) | **15/15** |
| `pnpm api:check` · `pnpm api:test` | ok · SQLite **99/99**, PostgreSQL **30 + 1 pulado** |
| `pnpm release:config:test` (scripts de release já existentes) | 3/3 |
| Desktop `tsc -b`, `eslint --max-warnings 0`, Vitest | 0 erros · 0 avisos · **791/791** |
| `pnpm web:build` | ok |
| **API local (SQLite) pelo executor**, porta 8799, banco temporário | `/api/health` 200; CORS liberado para 5173/5174/5175 e 1420, rejeitado para origem estranha; login com origem do `tauri dev` devolve token Bearer; OAuth sem credencial → `oauth_not_configured` |
| **Landing + admin local** pelo executor | Subiu em 5174 (5173 ocupada); `/` e `/admin` 200; URL local injetada; CORS API local↔landing ok |
| **Landing + admin staging** pelo executor | Subiu; URL do Heroku injetada |
| **Desktop** com URL staging e local | Build do frontend com cada URL: o bundle contém **somente** a URL escolhida (a injeção sobrepõe o `.env.local`) e **nenhum** nome de segredo de servidor |
| **API + PostgreSQL local** pelo executor | Subiu e logou usuário num servidor PostgreSQL local (**PGlite**) |
| Staging (validação anterior, somente leitura) | health 200, CORS do desktop ok, rotas protegidas 401 |

## O que NÃO foi testado (sem fingir)
- **`tauri dev` com a janela nativa** (compilar o Rust e abrir o app) não foi executado nesta tarefa; para o desktop provei a injeção pelo build do frontend e pelo `--dry-run` do executor. Testes Rust (`cargo`) não foram reexecutados: nenhuma linha de Rust mudou nesta tarefa (última validação: fmt/clippy ok, 238 testes).
- **PostgreSQL local real:** não há PostgreSQL instalado nesta máquina (e eu não instalo ferramentas globais sem autorização). Usei o PGlite (Postgres real em WASM, mesmo protocolo). Falta rodar com um Postgres instalado/Docker.
- **Windows e Linux:** os scripts só usam Node e tratam `pnpm.cmd` no Windows, mas rodei apenas no macOS.
- **Login Google/GitHub/Task Hub, Resend e e-mails reais:** não executados (exigem sua interação/credenciais).

## Pendências externas
1. `pnpm env:init` para criar `services/api/.env` (chaves locais aleatórias) e então, se quiser, mover a senha do admin do `.env.local` da raiz para lá e apagar o arquivo da raiz.
2. Para testar OAuth **local**: criar um OAuth Client/App só de desenvolvimento no Google e dois no GitHub (login e Task Hub) com os callbacks `http://127.0.0.1:8787/...` (guia §7).
3. Landing hospedada e `CACTOS_WEB_BASE_URL` real, para os links de verificação/recuperação; Resend com domínio verificado.
4. Teste em Windows/Linux e com PostgreSQL local real.
