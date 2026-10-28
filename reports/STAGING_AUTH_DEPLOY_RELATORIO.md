# Deploy da autenticação Google/GitHub — staging (2026-10-28)

Somente `cactos-ide-api-staging`. Sem produção, sem commit/push no repositório principal, sem alterar credenciais.

## Versão publicada
Heroku **v22** (deploy `96e89dd9`, 12:57 -03). Cópia do working tree de `services/api` enviada pelo `scripts/deploy-heroku.sh`. `web.1` Basic, `up`.

## Antes do deploy
| Item | Resultado |
|---|---|
| `CACTOS_GOOGLE_*` | CLIENT_ID (72 car., termina em `.apps.googleusercontent.com`), CLIENT_SECRET (35), REDIRECT_URI (esquema/host/caminho corretos, sem query) |
| `CACTOS_GITHUB_*` | CLIENT_ID (20), CLIENT_SECRET (40), REDIRECT_URI (corretos, sem query) |
| `CACTOS_TASKHUB_GITHUB_*` | Preservadas e intactas (ID 20, secret 40, redirect correto) |
| Testes da API | `api:check` ok; SQLite **99/99**; PostgreSQL **30 passam + 1 pulado** (por desenho) |
| Compatibilidade com desktop | `auth-client.ts` já envia `codeChallenge`/`codeVerifier`; CORS do `tauri dev` (`CACTOS_DESKTOP_EXTRA_ORIGINS`) e `.env.local` já apontam ao staging |
| Backup | **b004** concluído antes do deploy (b003, a002 e agendamento diário 03:00 BRT mantidos) |
| Migrations | Só `ADD COLUMN IF NOT EXISTS`/`CREATE INDEX IF NOT EXISTS`; nada destrutivo, nada apagado |

## Depois do deploy
- `/api/health` 200; subida limpa (`SIGTERM` anterior saiu com status 0); banco Available, 8,68 MB, 0/20 conexões.
- Logs: nenhum erro. (O filtro de "erros" achou 2 linhas do roteador de tentativas de login de **antes** das credenciais existirem — `oauth_not_configured`.)
- Todas as 19 variáveis anteriores preservadas, nenhuma alterada.
- **Rotas OAuth disponíveis:**
  - `POST /api/auth/oauth` (google/github) → devolve a URL de início na API.
  - `GET /api/auth/oauth/start` → 302 para o provedor com `state`, PKCE S256, redirect correto e cookie de vínculo `HttpOnly; Secure; SameSite=Lax`. Google com `openid email profile` + `nonce`; GitHub com `user:email`.
  - `POST /api/auth/oauth/desktop/start`: 400 sem PKCE, 400 com redirect fora do loopback, 200 válido. `…/desktop/exchange`: 400 sem verificador, 401 com código inválido.
  - `GET /api/auth/identities`, `POST /api/auth/oauth/link/start`, `DELETE /api/auth/identities/{google|github}`, `POST /api/auth/logout-all`: **401 sem login**.
  - Callback com `state` inventado (e com `error=access_denied`) → redireciona com `invalid_state`, sem sessão.
  - CORS: `http://localhost:1420` e `tauri://localhost` liberados; `https://evil.example` sem liberação. `/api/admin/metrics` sem login → 401.
- Não foi criado nenhum usuário e nenhum dado foi alterado.

## Achados que exigem sua atenção antes do teste real
1. **O GitHub do login usa o MESMO OAuth App do Task Hub** (mesmos client ID e secret). Um OAuth App do GitHub aceita **um** callback registrado, e o `redirect_uri` enviado precisa estar na mesma origem e **dentro do caminho** desse callback. Os dois callbacks (`/api/auth/oauth/callback/github` e `/api/taskhub/oauth/callback/github`) não são subcaminho um do outro; um dos fluxos vai falhar com "redirect_uri mismatch". Soluções: (a) criar um OAuth App separado para o login (recomendado; é o que o plano pedia) e trocar só `CACTOS_GITHUB_CLIENT_ID/SECRET`; ou (b) registrar o callback do app como `https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/` (cobre os dois). Não alterei nada.
2. `CACTOS_WEB_BASE_URL` ainda é a URL da API: o fim do fluxo **web** redireciona para `/?oauth=success` na própria API (sem página). O fluxo **desktop** não é afetado.
3. Desktops antigos (sem PKCE) não concluem o login social; o app do repositório já envia o PKCE.

## Pendências para o login real
1. Resolver o item 1 (app GitHub).
2. No `tauri dev` (reinicie para ler o `.env.local`): "Continuar com Google" e "Continuar com GitHub"; cancelar no navegador (deve mostrar "Você cancelou o login"); e-mail de conta existente (deve explicar que é preciso entrar pelo método original).
3. Tela de consentimento do Google em modo teste: seu e-mail precisa estar em "Usuários de teste".
4. Landing hospedada + `CACTOS_WEB_BASE_URL` para testar vínculo/desvínculo na web.
5. Resend configurado para verificação de e-mail e recuperação de senha.
