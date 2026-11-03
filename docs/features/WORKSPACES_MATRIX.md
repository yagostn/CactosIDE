# Workspaces e orquestração multiagente — matriz da Fase 0

Auditoria de 2026-11-03 sobre o repositório existente. Estados: **OK** (implementado e funcional),
**Parcial**, **Não impl.**, **Refatorar**.

Baselines antes de qualquer mudança: vitest 796 ✔, eslint limpo, `cargo test --lib` 240 ✔ (4 ignorados),
API 30 ✔ (1 skip) em SQLite e Postgres/PGlite.

## Achados da auditoria

- Tauri 2 (Rust `lib.rs` com ~17k linhas + módulos `orch_*`, `checkpoints`, `mcp_*`, `host_processes`), React 19 + `@xyflow/react`, SQLite via `sqlx`.
- A tabela `workspaces` (migration 0001) é **layout de canvas por projeto**, não tenancy. Não reutilizar; o tenant usa outro nome.
- Produção da API usa **Postgres** (`DATABASE_URL`); desenvolvimento usa SQLite. Os testes rodam nos dois.
- Credenciais: sessão no keyring do SO (`lib.rs`, serviço `<bundle>.cactos-session`).
- Notificações nativas: **sem** `tauri-plugin-notification` no `Cargo.toml` nem nas capabilities.

## Matriz

| Fase  | Item                                                                     | Estado           | Observação                                                                    |
| ----- | ------------------------------------------------------------------------ | ---------------- | ----------------------------------------------------------------------------- |
| 1     | Organizações, membros, papéis, convites, equipes, auditoria (servidor)   | **OK**           | `services/api/src/tenancy.mjs`, testado (unit + HTTP, SQLite e Postgres)      |
| 1     | Workspace Pessoal                                                        | **Parcial**      | existe como `personal:<userId>` na API; o desktop ainda não o usa             |
| 1     | Switcher no header / troca sem reiniciar                                 | **Não impl.**    |                                                                               |
| 1     | `tenant_id` nas tabelas locais (`projects`, `orch_*`, `ssh_connections`) | **Não impl.**    | exige migration 0023 com backfill para o Pessoal                              |
| 1     | RLS Postgres                                                             | **Não impl.**    | isolamento é por checagem nos handlers                                        |
| 1     | Papéis checados nos executores (Rust)                                    | **Não impl.**    |                                                                               |
| 2     | Central de conexões por workspace / keyring com tenant                   | **Não impl.**    | Task Hub e SSH existem, sem escopo de tenant                                  |
| 3     | Orchestrator Core, Scheduler, Agent Runtime                              | **OK / Parcial** | `orch_engine.rs`, `orch_store.rs`, `orch_model.rs`                            |
| 4     | DAG com detecção de ciclo, tarefas prontas                               | **OK**           | `orch_model.rs::detect_cycle`, `ready_tasks`                                  |
| 5     | Execução paralela, retries, cancelamento                                 | **Parcial**      | limites configuráveis por projeto; sem perfil por workspace                   |
| 6     | Smart Router                                                             | **Parcial**      | `suggest_assignee`; sem métricas históricas persistidas                       |
| 7     | Shared Context versionado                                                | **OK / Parcial** | `orch_memory`, manifesto de contexto; sem nível Workspace                     |
| 8     | Conflict Guard / worktrees                                               | **OK / Parcial** | worktrees, `claims_overlap`, `conflicts` em `orch_tasks`                      |
| 9     | Checkpoints e recuperação                                                | **Parcial**      | `checkpoints.rs`; estados atuais ≠ lista do prompt (usar alias, não renomear) |
| 10–11 | Mission Control / construtor de fluxos                                   | **Parcial**      | Canvas e `WorkflowPanel` existem; nós Planner/Condição/Integração a avaliar   |
| 12    | Modos Automático/Manual                                                  | **Parcial**      |                                                                               |
| 13    | Barramento Canvas/Chat/Terminal                                          | **Parcial**      | Message Bus existe                                                            |
| 14    | Notificações nativas                                                     | **Não impl.**    |                                                                               |
| 15    | Orchestration Profiles + herança de políticas                            | **Não impl.**    |                                                                               |
| 16    | Benchmarks                                                               | **Não impl.**    | há teste de medição de detecção de agentes                                    |
| 17    | Segurança multi-tenant                                                   | **Parcial**      | só na API                                                                     |
| 18    | Testes                                                                   | **Parcial**      | novos: `tenancy.test.mjs` (8) + 1 integração HTTP                             |
| 19    | Documentação                                                             | **Parcial**      | este arquivo e `docs/architecture/WORKSPACES.md`                              |

## Ordem recomendada do restante

1. Migration 0023 (`tenants` local + `tenant_id` nullable + backfill Pessoal) e `tenancy.rs`.
2. Switcher no header consumindo `GET /api/workspaces`; cache do tenant ativo nos comandos Rust.
3. `tenant_id` em `orch_*`; processos continuam presos ao tenant de origem.
4. Keyring com tenant no nome do serviço.
5. `notifications.rs` + `tauri-plugin-notification`.
6. Orchestration Profiles com herança (política da organização não pode ser enfraquecida).
