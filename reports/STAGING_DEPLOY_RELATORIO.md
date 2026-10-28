# Relatório de deploy — staging `cactos-ide-api-staging` (2026-10-28)

Somente staging. Sem commit/push no repositório principal, sem produção, sem alteração de segredos.

## Versão publicada
- Heroku **v12** (deploy `574643ec`) às 11:53 (-03) e **v13** (variável `CACTOS_DESKTOP_EXTRA_ORIGINS`).
- Origem: cópia do working tree de `services/api` (HEAD local `53ea82c` + alterações ainda não commitadas), enviada por repositório git descartável pelo `scripts/deploy-heroku.sh`. Node 24.22.1 (o Heroku avisou que `engines.node ">=24"` é uma faixa ampla; fixar em `24.x` é recomendado).

## Resultado do deploy
Build ok, release ok, `web.1` subiu em ~1 s. Dois reinícios (deploy e config) com `SIGTERM` e saída **status 0** (encerramento limpo novo). Logs de subida: apenas "Cactos API ouvindo…". 0 ocorrências de error/crash/H1xx/R1x/ECONN/unhandled nas últimas 200 linhas.

## Testes executados (antes do deploy)
`pnpm api:check` ok; `pnpm api:test`: SQLite 78/78; PostgreSQL (mesma suíte de integração, PGlite) 20 passam + 1 pulado de propósito. Contra o staging, só leituras: nenhum usuário criado, nenhum dado alterado.

## Verificações no staging (pós-deploy)
| Verificação | Resultado |
|---|---|
| `/api/health` | 200 `{"status":"ok"}` |
| PostgreSQL | Available, PG 18.4, 8.6 MB/1 GB, 0/20 conexões; API subiu aplicando o esquema (`IF NOT EXISTS`) sem erro |
| Rotas protegidas sem login | `/api/admin/metrics` 401, `/api/admin/users` 401, `/api/taskhub/connections` 401, `/api/auth/me` → `{"user":null}` |
| CORS (preflight do login) | `http://localhost:1420` liberado; `tauri://localhost` liberado; `https://evil.example` **sem** allow-origin |
| Cabeçalhos | HSTS, `nosniff`, `Referrer-Policy: no-referrer` presentes |
| OAuth não configurado | `oauth_not_configured` (não simula login) |

## Estado do banco e backups
Sem migração destrutiva: o caminho de subida só tem `CREATE TABLE/INDEX IF NOT EXISTS` e `ADD COLUMN IF NOT EXISTS`. Backups: `b001`, `a002` (agendado), `b003` (manual, imediatamente antes deste deploy). Agendamento diário 03:00 America/Sao_Paulo ativo. Nada restaurado, copiado ou apagado.

## Configurações (somente nomes e comprimentos)
Preservadas todas as 10 variáveis anteriores; acrescentada 1: `CACTOS_DESKTOP_EXTRA_ORIGINS`.
- Task Hub GitHub: `CLIENT_ID` (20 caracteres), `CLIENT_SECRET` (40), `REDIRECT_URI` (esquema, host e caminho idênticos ao callback esperado `…/api/taskhub/oauth/callback/github`, sem query), `TASKHUB_TOKEN_KEY` (64) e `ADMIN_MFA_ENCRYPTION_KEY` (64) — presentes e não alterados.
- **Não definidas:** login Google (`CACTOS_GOOGLE_*`), login GitHub (`CACTOS_GITHUB_*`), `CACTOS_RESEND_API_KEY`/`CACTOS_EMAIL_FROM`, `CACTOS_BOOTSTRAP_ADMIN_*`, OAuth de Trello/Notion/Linear/Jira.

## Pendências para testar o login real
1. **Admin:** definir `CACTOS_BOOTSTRAP_ADMIN_EMAIL` e `_PASSWORD` (reinicia a API); no primeiro acesso cadastrar MFA (obrigatório em produção).
2. **Login por e-mail/senha no desktop:** cadastro exige entrega de e-mail para verificar a conta — configurar Resend (`CACTOS_RESEND_API_KEY`, `CACTOS_EMAIL_FROM`, domínio verificado) e hospedar o site que serve `/verify` (`CACTOS_WEB_BASE_URL`); alternativa de teste: criar o admin pelo bootstrap (já nasce verificado).
3. **Login Google/GitHub:** criar os apps OAuth com os callbacks `<base>/api/auth/oauth/callback/google` e `…/github` e definir `CACTOS_GOOGLE_*` / `CACTOS_GITHUB_*`.
4. **Task Hub GitHub:** credenciais já estão no Heroku; falta uma sessão de usuário para iniciar o fluxo no app (Task Hub → OAuth) e autorizar no GitHub — teste manual seu, pois cria conexão real.
5. **Desktop:** reiniciar o `tauri dev` (lê `apps/desktop/.env.local`) e testar login; a origem `http://localhost:1420` já está liberada no staging.
6. Opcional: fixar `engines.node` em `24.x`.
