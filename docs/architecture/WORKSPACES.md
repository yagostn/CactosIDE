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

## Limitações conhecidas

- RLS do Postgres **não** está ativo; o isolamento depende dos handlers. Habilitar exige `SET app.user_id` por requisição.
- O desktop ainda não consome estas rotas (sem switcher, sem `tenant_id` local).
- Sem recurso de excluir organização nem revogar convite via HTTP (a coluna `revoked_at` existe).
- Envio de e-mail de convite não implementado.
