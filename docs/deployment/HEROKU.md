# API única oficial no Heroku

App: `cactos-ide-api-staging` — https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com (região `us`, stack `heroku-24`).
Apesar do nome histórico conter `staging`, este é o único backend oficial do Cactos IDE. Beta e Produção são canais do updater desktop, não ambientes separados da API. Não criar outro app Heroku nem outro banco.

## Custo (orçamento US$ 312 ÷ 24 meses = US$ 13/mês)

| Item | Plano | Custo |
|---|---|---|
| Dyno `web` | Basic (não hiberna) | US$ 7/mês |
| Banco | Heroku Postgres Essential-0 (1 GB, 20 conexões) | US$ 5/mês |
| **Total** | | **US$ 12/mês** (US$ 288 em 24 meses; sobram US$ 24) |

Conferir o que está contratado: `heroku ps:type -a cactos-ide-api-staging` e `heroku addons -a cactos-ide-api-staging`.

## Como a API roda

- `services/api/Procfile`: `web: node src/server.mjs` (Node 24).
- O banco é escolhido pelo ambiente: `DATABASE_URL` (Postgres, Heroku) ou `CACTOS_API_DATABASE` (SQLite, desenvolvimento e testes). A camada está em `services/api/src/db.mjs`.
- O esquema é criado na subida (`CREATE TABLE IF NOT EXISTS`), incluindo o MFA administrativo. Não há etapa de migração manual no Postgres.
- O Heroku injeta `PORT`; a API escuta em `0.0.0.0` nesse caso. `CACTOS_TRUST_PROXY=true` faz o limitador de taxa e o MFA usarem o IP real (último item de `X-Forwarded-For`).
- Em `SIGTERM` (reinício/deploy) a API fecha as conexões e o pool do banco.
- `NODE_ENV=production`: cookies `Secure`, MFA obrigatório para administradores e manifestos de release validados.

## Variáveis de configuração (`heroku config -a cactos-ide-api-staging`)

Já definidas: `NODE_ENV`, `CACTOS_TRUST_PROXY`, `CACTOS_ALLOWED_ORIGINS`, `CACTOS_WEB_BASE_URL`, `CACTOS_PUBLIC_RELEASE_REPO`, `CACTOS_TASKHUB_TOKEN_KEY` e `CACTOS_ADMIN_MFA_ENCRYPTION_KEY` (chaves aleatórias guardadas só no Heroku) e `DATABASE_URL` (do add-on).

Na produção atual, `CACTOS_ALLOWED_ORIGINS` deve incluir `https://cactoside.vercel.app` além das origens Tauri, e `CACTOS_WEB_BASE_URL` deve ser `https://cactoside.vercel.app`. A landing encaminha `/api/*` ao Heroku por `apps/web/vercel.json`, mantendo os cookies de sessão como first-party. Os callbacks OAuth permanecem cadastrados no Heroku; para o fluxo web, o callback válido continua uma única vez em `/api/auth/oauth/continue/:provider` pela landing antes de consumir o `state` e criar a sessão.

Ainda **não** definidas (dependem de credenciais suas):

- Conta administrativa: `CACTOS_BOOTSTRAP_ADMIN_EMAIL` e `CACTOS_BOOTSTRAP_ADMIN_PASSWORD`. Com `NODE_ENV=production` o administrador precisa cadastrar MFA no primeiro acesso.
- OAuth de login (Google/GitHub) e do Task Hub (GitHub, Trello, Notion, Linear, Jira): `CACTOS_*_CLIENT_ID/SECRET` e `CACTOS_*_REDIRECT_URI`. Os redirects têm o formato `https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/auth/oauth/callback/<provedor>` e `.../api/taskhub/oauth/callback/<provedor>`; use o mesmo valor ao criar o app em cada provedor.
- E-mail transacional: `CACTOS_EMAIL_WEBHOOK_URL` e `CACTOS_EMAIL_WEBHOOK_TOKEN`. Sem isso a verificação de e-mail e a redefinição de senha não são entregues.
- `CACTOS_RELEASE_MANIFEST` e `CACTOS_UPDATER_MANIFEST` são legados da rota única `/api/updates`; as rotas oficiais `/api/updates/alpha`, `/api/updates/beta` e `/api/updates/production` consultam diretamente `CACTOS_PUBLIC_RELEASE_REPO`.

Definir sem expor valores no terminal: `heroku config:set -a cactos-ide-api-staging NOME="valor"`.

## Publicar uma nova versão da API

```bash
cd services/api
./scripts/deploy-heroku.sh cactos-ide-api-staging
```

O script clona o repositório Git do app num diretório temporário, sincroniza somente o conteúdo publicável de `services/api`, gera o `package-lock.json`, cria um commit de deploy nesse repositório de implantação e faz push fast-forward. Ele não altera o histórico do monorepo, não usa force push e falha se o remoto avançar durante a operação.

## Apontar o app desktop para a API oficial

Use a origem HTTPS oficial em builds distribuídos:

```text
CACTOS_API_URL=https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com
CACTOS_UPDATER_ENDPOINT=https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/updates/beta
```

Para Alpha use `/api/updates/alpha`; para uma versão sem prerelease, use `/api/updates/production`. As três rotas consultam o mesmo repositório público de releases e compartilham a mesma API, banco e autenticação.

## Backups do PostgreSQL

- O Essential-0 aceita backup manual e **agendado**. Em 2026-10-28 foi capturado o backup `b001` e o agendamento diário foi criado: `heroku pg:backups:schedules -a cactos-ide-api-staging` → `DATABASE_URL: daily at 3:00 America/Sao_Paulo`.
- O Heroku informa que a "proteção contínua" já está ativa neste banco. Mesmo assim, backups lógicos de bancos grandes podem falhar; reavalie ao passar de alguns GB.
- Nada foi restaurado nem sobrescrito. Restauração é manual e destrutiva para o banco de destino: `heroku pg:backups:restore b001 DATABASE_URL -a cactos-ide-api-staging --confirm cactos-ide-api-staging` — só faça com decisão consciente (de preferência num banco novo: `heroku addons:create heroku-postgresql:essential-0` + `heroku pg:backups:restore ... <novo>`).
- Desfazer o agendamento: `heroku pg:backups:unschedule -a cactos-ide-api-staging`.

## Testes

`pnpm api:test` roda a suíte em dois bancos: SQLite (78 testes) e a **mesma** suíte de integração em Postgres de verdade (PGlite, `CACTOS_TEST_BACKEND=postgres`). Apenas `pnpm --filter @cactos-ide/api test:postgres` roda só a parte Postgres.

## Limites conhecidos

- PGlite é um Postgres completo, mas com uma única conexão: concorrência real entre várias conexões do `pg.Pool` só é exercitada de verdade num Postgres com múltiplas conexões (o do Heroku). Os testes de concorrência validam a lógica (atomicidade das instruções SQL, `RETURNING`, restrições UNIQUE), não o paralelismo do servidor de banco.
- Fluxos de OAuth de Task Hub com Trello, Notion, Linear e Jira são cobertos por testes unitários de montagem de requisição; o fluxo ponta a ponta com servidor falso existe para GitHub (login e Task Hub).
