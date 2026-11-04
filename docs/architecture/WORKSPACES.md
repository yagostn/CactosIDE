# Workspaces e organizações (servidor)

Implementado em `services/api/src/tenancy.mjs`; roteado em `server.mjs` por `handleTenancyRoute`.

## Modelo

- **Pessoal**: não é linha de banco; é o próprio usuário (`personal:<userId>`). Ninguém consegue endereçá-lo por outro usuário.
- **Organização**: `organizations`, `organization_members (organization_id, user_id, role)`, `organization_invites`, `teams`, `team_members`, `workspace_audit_logs`.
- Equipes vivem dentro da organização (sem segundo nível de tenancy); só membros da organização entram.
- Papéis: `VIEWER < DEVELOPER < ADMIN < OWNER`.

## Regras de autorização (todas no servidor)

| Ação                     | Papel mínimo                         | Restrições                                                 |
| ------------------------ | ------------------------------------ | ---------------------------------------------------------- |
| Ler membros/equipes      | VIEWER                               |                                                            |
| Convidar                 | ADMIN                                | não concede papel acima do próprio; só OWNER cria OWNER    |
| Alterar papel            | ADMIN                                | não altera quem tem papel superior; último OWNER protegido |
| Remover membro           | ADMIN (ou o próprio, qualquer papel) | último OWNER protegido                                     |
| Criar equipe / auditoria | ADMIN                                |                                                            |

- Não-membro recebe **404** (não confirma que a organização existe).
- Convite: token aleatório devolvido uma única vez; o banco guarda só o SHA-256. Aceite exige e-mail verificado igual ao do convite, uso único, validade de 7 dias. O e-mail não é enviado automaticamente (o token é devolvido ao convidante).
- Auditoria registra ações administrativas sem tokens.
- Mudança de papel e remoção rodam em transação que trava a linha da organização (`SELECT … FOR UPDATE`, só Postgres) antes de contar OWNERs, para que dois OWNERs não se rebaixem ao mesmo tempo e deixem a organização sem dono. O SQLite já serializa com `BEGIN IMMEDIATE`. **Esse lock não tem teste de corrida**: o PGlite usa uma única conexão e não reproduz a concorrência.

## API

`GET /api/workspaces`, `POST /api/orgs`, `GET|PATCH|DELETE /api/orgs/:id/members[/:userId]`,
`POST /api/orgs/:id/invites`, `POST /api/invites/accept`, `GET|POST /api/orgs/:id/teams`,
`POST /api/orgs/:id/teams/:teamId/members`, `GET /api/orgs/:id/audit`.

## Desktop (Tauri)

- **Dados**: migration `0023_tenants` cria `tenants` (Pessoal + organizações em cache) e `tenancy_state` (Workspace ativo, persistido), e adiciona `tenant_id` a `projects`, `ssh_connections` e `orch_teams` com `DEFAULT 'personal'` (backfill sem reescrever linhas). `0024` guarda preferências de notificação e `0025` perfis/política.
- **Módulos Rust** (fora do `lib.rs`): `tenancy.rs`, `profiles.rs`, `router.rs`, `secrets.rs`, `notifications.rs`.
- **Troca de Workspace** só muda o que é listado (`list_projects`, `list_ssh_connections`); terminais, processos e agentes seguem rodando. A UI recarrega a lista de projetos e fecha as abas dos projetos do outro Workspace (as sessões continuam no backend).
- **Sem login** só existe o Pessoal e nenhuma chamada de rede é feita; sem acesso a uma organização, o ativo volta ao Pessoal e os dados dela ficam ocultos (não apagados).
- **Revalidação de papel**: para escrita em organização o papel em cache só vale por 1 h desde a última sincronização (`ROLE_CACHE_TTL_SECS`); o seletor ressincroniza a cada 5 min e ao focar a janela, então remoção/rebaixamento chega em minutos. Offline por mais de 1 h, escritas na organização são recusadas.
- **Dados locais de organização perdida** ficam ocultos; `tenancy_forget` apaga só as linhas do banco (nunca arquivos, nunca o Pessoal) e exige que o acesso já tenha sido perdido.
- **Autorização nos executores** (`tenancy::require_project_access`): usa o Workspace **do projeto**, não o ativo. `start_agent_runtime` exige DEVELOPER+ e os comandos `orch_*` de escrita exigem DEVELOPER (configurações: ADMIN); leitura exige acesso disponível. O papel local é cache do que a API informou; a API segue como autoridade e é reconsultada a cada sincronização.
- **Políticas** (`profiles.rs`): a política da organização (`PUT /api/orgs/:id/policy`, ADMIN) é um **piso**; o perfil local só restringe mais (interseção de agentes, menor concorrência, união de diretórios restritos, aprovação sensível ligada se qualquer lado exigir). Aplicada no início de agentes e como teto em `get_settings`.
- **Credenciais**: `secrets.rs` guarda segredos no keyring com um _service_ por Workspace (`<bundle>.cactos-ws.<tenant>`); o valor nunca volta ao WebView. Ainda não há adaptador de provedor que consuma esses segredos (a função `read` existe, sem uso) e o token de sessão Cactos segue sendo por usuário.
- **Smart Router**: `router.rs` reordena sugestões com taxa de sucesso e tempo médio reais das tarefas do mesmo Workspace (mínimo 3 execuções) e remove agentes proibidos pela política. Não há retentativa automática com outro agente.
- **Notificações**: `notifications.rs` + `tauri-plugin-notification`, ligadas a `orch_events`: execução concluída (só quando não resta tarefa ativa), erro de agente, aprovação necessária e tarefa bloqueada por conflito. Preferência por Workspace e tipo (comandos `notification_prefs_get/set`, sem tela ainda). Não notifica com a janela em foco, exceto aprovação. Cancelamento não gera notificação (não há evento próprio).
- **SSH**: conexões são por Workspace; o _upsert_ não sobrescreve conexão de outro Workspace. A busca por id agora exige Workspace dono, papel DEVELOPER+ e, quando há projeto registrado, o mesmo Workspace do projeto.

## Orquestrador e Workflow Builder

- **Fluxo = grafo + coordenação, não um motor.** `flows.rs` guarda a definição (por Workspace, versionada, exportável como `cactos-flow` v1) e, ao executar, cria uma TAREFA do orquestrador por nó de trabalho somente quando o nó se torna alcançável. Retentativas, fallback, cancelamento, critérios por evidência, limites/políticas e notificações são os do orquestrador. O coordenador só resolve condição, aprovação, integração e resultado, e é idempotente (retoma após reiniciar o app). O contexto das etapas anteriores vai no texto da tarefa, marcado como dado não confiável.
- **Fallback** (`orch_fallback.rs`): opcional (`autoFallback`), só para tarefa somente leitura, nunca para tarefa marcada como irreversível (a integração marca), máximo de 3 tentativas, nunca repete agente, respeita a política do Workspace e abre sessão nova (não retoma a do agente que falhou).
- **Contexto do Workspace** (`workspace_context.rs`) reaproveita `orch_memory` com o escopo `workspace:<tenant>`.
- **Revalidação**: escrita em organização vale com papel confirmado há até 1 h; operações sensíveis, até 5 min; o seletor reconfirma a cada 60 s e ao focar. Offline por mais tempo bloqueia escrita/ações sensíveis em organização (o Pessoal nunca depende disso).

## QA desktop (ponte de debug)

`qa.rs` abre, só em build de debug e com `CACTOS_QA=1` + porta + token (≥16 caracteres), um servidor em `127.0.0.1` que avalia JS na webview. É uma ferramenta de teste: nada nela contorna permissões (o JS usa os mesmos comandos Tauri da UI) e ela não existe em release. Use sempre `scripts/qa/qa-app.mjs`, que isola o app (`dev.cactoside.qa.*`), zera a URL da API e nunca controla o app de uso pessoal. Limite conhecido: a ponte NÃO substitui um WebDriver (não há captura de tela nem arrasto confiável).

## Evidência de teste

Rust: `tenancy` (5), `profiles` (4), `notifications` (3), `router` (2), `secrets` (1). API: `tenancy.test.mjs` (11) + integração HTTP (SQLite e Postgres/PGlite). Vitest: `WorkspaceSwitcher.test.tsx` (3).

## RLS no Postgres — avaliado, não ativado

O papel de conexão do Heroku é dono das tabelas; RLS só o alcançaria com `FORCE ROW LEVEL SECURITY` e com `SET LOCAL app.user_id` em toda requisição, dentro de transação (o pool atual executa consultas soltas). Ativar sem isso bloquearia leituras legítimas ou seria ignorado. O PGlite dos testes roda como superusuário (RLS não se aplica), então a política não seria verificável pela suíte atual. Fica como trabalho futuro; a defesa em profundidade atual são as checagens por papel em cada função de `tenancy.mjs`.

## Limitações conhecidas

- RLS do Postgres **não** está ativo; o isolamento depende dos handlers. Habilitar exige `SET app.user_id` por requisição.
- E-mail de convite só sai se `CACTOS_RESEND_API_KEY`+`CACTOS_EMAIL_FROM` (ou webhook) estiverem configurados; sem provedor o token volta ao convidante. O envio real não foi exercitado contra um provedor.
- Excluir organização apaga membros, equipes, convites, política e auditoria da organização (cascata) e é irreversível; exige OWNER e o nome digitado.
- Dados locais (projetos, SSH, execuções) de uma organização excluída ou da qual o usuário saiu ficam ocultos no disco, sem limpeza automática.
