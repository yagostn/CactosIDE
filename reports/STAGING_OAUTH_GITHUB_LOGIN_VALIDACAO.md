# Validação do OAuth no Heroku Staging (2026-10-28)

Somente `cactos-ide-api-staging`. Nenhum deploy, commit, push, alteração de credencial/Config Var, usuário criado ou autorização OAuth em nome de alguém foi feito. Nenhum segredo foi exibido (valores comparados só por hash ou comprimento).

## Release atual e necessidade de deploy
- Release atual: **v24** (v22 = último deploy de código, `96e89dd9`; v23 e v24 = você trocou `CACTOS_GITHUB_CLIENT_ID` e `CACTOS_GITHUB_CLIENT_SECRET`). `web.1` Basic `up`.
- **Novo deploy: NÃO necessário.** Nenhum arquivo de `services/api` foi alterado depois do deploy v22, e as alterações locais de desktop/web não rodam no Heroku. A troca de Config Vars já reiniciou a API com as novas credenciais.

## Estado do OAuth
| Fluxo | Config | Callback (exato) | Início do fluxo |
|---|---|---|---|
| Google login | ID (72), secret (35), redirect — presentes | `/api/auth/oauth/callback/google` ✔ | `accounts.google.com`, `client_id` = o configurado (hash confere), `openid email profile`, `nonce`, PKCE S256 |
| GitHub login | ID (20), secret (40), redirect — presentes | `/api/auth/oauth/callback/github` ✔ | `github.com`, `client_id` = o do login (hash confere), escopo `user:email`, PKCE S256 |
| GitHub Task Hub | ID (20), secret (40), redirect, `TASKHUB_TOKEN_KEY` (64) — presentes e **preservados** | `/api/taskhub/oauth/callback/github` ✔ | Exige sessão (401 sem login): não iniciado para não criar conta/conexão. Validado por config + teste automatizado (usa o client do Task Hub, nunca o do login) |
- **OAuth Apps do GitHub separados: SIM.** Client ID e Client Secret do login são diferentes dos do Task Hub (e diferentes do Google). O risco "mesmo app/redirect_uri mismatch" do relatório anterior está resolvido do lado do Heroku.
- Não verifiquei as configurações **dentro** do GitHub/Google (só você vê): o app novo do GitHub deve ter o callback exato acima; o do Task Hub, o seu; o Google deve listar o seu e-mail em "Usuários de teste".

## Testes executados
| Verificação | Resultado |
|---|---|
| `pnpm api:check` | ok |
| `pnpm api:test` SQLite | **99/99** |
| `pnpm api:test` PostgreSQL (suíte de integração) | **30 passam, 1 pulado de propósito** |
| Desktop `tsc -b` / `eslint --max-warnings 0` | 0 erros, 0 avisos |
| Desktop testes de autenticação (`auth-client`, `AuthGate`) | 10/10 |
| Landing `tsc --noEmit` | ok (API não tem etapa de build: é Node puro) |
Cobertos pelos testes automatizados (com provedores falsos, sem credenciais reais): cadastro e login por senha; início Google/GitHub/Task Hub; `state` inválido, reutilizado e expirado; PKCE e verificador errado; `nonce` do Google; replay (código de troca e `state` de uso único, também em paralelo); sessões web e desktop; vincular/desvincular; logout, logout-all e revogação; permissões administrativas; concorrência.

## PostgreSQL e backup
Disponível, PG 18.4, 8,68 MB / 1 GB, 0/20 conexões. **Backup manual `b005` concluído** antes das verificações (37,5 KB). Backups anteriores `b004`, `b003`, `a002` mantidos; agendamento diário às 03:00 America/Sao_Paulo ativo. Esquema: as alterações do v22 são só `ADD COLUMN IF NOT EXISTS`/`CREATE INDEX IF NOT EXISTS` (aditivas, idempotentes); a API sobe aplicando-as sem erro, o que confirma a compatibilidade. Nada destrutivo, nada apagado, nenhum usuário recriado, nenhuma permissão alterada.

## Staging (validações ao vivo, somente leitura)
- `/api/health` **200**; sem erros críticos nos logs (281 linhas: 0 crash/H1xx/R1x/ECONN/exceção; todos os reinícios com status 0).
- **Nenhuma credencial nos logs:** 7 valores secretos comparados e 0 padrões suspeitos (`client_secret=`, `access_token`, `id_token`, `Bearer ey…`).
- Rotas protegidas sem login → **401**: `/api/admin/metrics`, `/api/admin/users`, `/api/auth/identities`, `/api/auth/oauth/link/start`, `/api/taskhub/oauth/start`, `/api/taskhub/connections`, `/api/auth/logout-all`.
- CORS: `http://localhost:1420`, `tauri://localhost`, `http://tauri.localhost` liberados; `https://evil.example` e `null` **rejeitados**.
- `desktop/start`: 400 sem PKCE e 400 com redirect fora do loopback. Callback com `state` inventado → `invalid_state`, sem sessão.

## Desktop
- `apps/desktop/.env.local` aponta para o staging (`VITE_CACTOS_API_URL` confere com a URL do app).
- Usa o fluxo PKCE novo (`createDesktopPkce` → `codeChallenge` no início, `codeVerifier` na troca) e valida o `state` do retorno.
- Botões "Continuar com Google" e "Continuar com GitHub" presentes (desabilitados e "Aguardando o navegador…" durante o login).
- Navegador padrão via `openExternal` + permissão `shell:allow-open`; retorno por loopback `127.0.0.1` validado na API e no Rust.
- Erros em português para cancelamento, conta existente, e-mail não verificado, conta bloqueada, `state` expirado, provedor indisponível etc.
- **O app não está em execução** (nenhum processo `tauri dev`) e há sessão gráfica (Aqua). Não o iniciei, porque o login exige a sua interação e o app abriria com os seus dados locais.

## Configurações pendentes
1. `CACTOS_WEB_BASE_URL` ainda aponta para a API: o fim do login **web** cai na API sem página. Não afeta o desktop.
2. Resend (`CACTOS_RESEND_API_KEY`, `CACTOS_EMAIL_FROM`) e landing hospedada, para verificação de e-mail e recuperação de senha.
3. Conferir nos consoles: callback do app novo do GitHub = `https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/auth/oauth/callback/github`; Google com seu e-mail em "Usuários de teste".

## Passos para o teste manual (desktop)
1. `cd apps/desktop && pnpm tauri dev` (lê o `.env.local`; a origem `http://localhost:1420` já está liberada).
2. Na tela de login: **Continuar com Google** → o navegador padrão abre → escolha a conta → o app entra. Repita com **GitHub**.
3. Cancele a autorização no navegador: o app deve mostrar "Você cancelou o login…" sem ficar esperando.
4. Se já tiver conta com o mesmo e-mail por senha, o login social deve ser recusado explicando que é preciso entrar pelo método original (comportamento de segurança).
5. Depois de entrar: Configurações → Contas/Task Hub → "OAuth" do GitHub deve abrir o **app do Task Hub** (outro client_id) sem afetar o login.
6. Sair e entrar de novo com o mesmo provedor deve voltar à **mesma** conta (sem duplicar).

## Problemas encontrados
Nenhum bloqueador. Observações: (a) o backup cresceu de 35,7 KB (b004) para 37,5 KB (b005): há dados novos desde o deploy (provavelmente suas tentativas de login/admin); não investiguei nem alterei; (b) o fluxo de início do Task Hub não pôde ser exercitado sem uma sessão autenticada, por isso a validação dele é por configuração e teste automatizado.
