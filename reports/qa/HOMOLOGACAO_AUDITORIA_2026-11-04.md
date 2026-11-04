# Auditoria e homologação — 2026-11-04 (macOS, build de debug, app de QA isolado `dev.cactoside.qa.audit`)

Escopo: somente testes reais e medições, porque o Codex editava notifications.rs, terminal, App.tsx e lib.rs em paralelo.
Única correção feita: `orch_engine.rs` (commit 9dffe2d). Windows/Linux: NÃO executados (apenas análise).

## Suítes
| Suíte | Resultado |
|---|---|
| `tsc -p tsconfig.app.json` | OK |
| ESLint `--max-warnings 0` | OK |
| Vitest | 835/836; 1 falha intermitente (`McpHub.test.tsx`), passa 2/2 isolada |
| `cargo test --lib` | 288 OK, 5 ignorados (antes da correção; 294 testes após o novo) |
| API (`pnpm api:test`) | 115/115 |
| `cargo clippy -D warnings` | FALHA em `notifications.rs:139` (`deliver` com 9 argumentos), código do Codex ainda não commitado |

## Testes reais
| Módulo | Status | Real | Evidência / pendência |
|---|---|---|---|
| Workspaces | OK | Sim | 2 Workspaces locais, 1 projeto temporário cada; `list_projects` isolado; Codex (FE) e Claude (BE) em paralelo, resultados e notificações no tenant correto |
| Orquestração 3 etapas | Parcial | Sim | Claude implementa → Codex revisa (contexto transferido) → etapa 3 com Claude. Gemini inviável (abaixo) |
| Notificações nativas | Parcial | Registro no banco: sim. Banner/clique no SO: NÃO comprovado | `send_test` retornou ok, mas a captura não mostra banner; app de dev sem bundle |
| Performance | Parcial | Sim | Processo principal em repouso, 2 Workspaces, 0 agentes: RSS 116 MB, CPU média 0,39 %, pico 2,3 %. WebView não medido; sem cenários com agentes/30 min; havia outro app de QA e o Codex rodando em paralelo |
| Canvas, Chat, Terminal, SSH, sincronização | Não testados nesta rodada | Não | Seguem como na matriz de 2026-11-03 |

## Problemas encontrados
1. CORRIGIDO (9dffe2d): a 3ª etapa somente leitura lia o projeto principal e dizia que `multiplica` não existia. `upstream_worktree` só olhava a dependência direta. Teste de regressão `terceira_etapa_somente_leitura_herda_o_worktree_da_primeira`.
2. ABERTO (`lib.rs`, `gemini_args`): emite `-p --output-format …` com o prompt no fim; o Gemini CLI 0.65.0 responde `Not enough arguments following: p`. Correção: `-p <prompt>` por último ou `--prompt=<texto>`. Mesmo assim, a conta do Gemini CLI está inelegível (`IneligibleTierError: UNSUPPORTED_CLIENT`, migração para Antigravity): limitação externa.
3. ABERTO (`tenancy.rs::project_tenant`, `lib.rs::handle_claude_permission_request`): pedidos de ferramenta do Claude (Edit) em tarefa com worktree são gravados com o caminho do worktree, que não é um projeto registrado. Consequências: `list_approvals(projeto)` devolve `[]` (o `AgentsPanel` consulta por `project.path`); a notificação "Aprovação necessária" é arquivada no Workspace Pessoal em vez do Workspace da tarefa; a tarefa fica em `running` até alguém aprovar. Correção sugerida: resolver o worktree para o projeto dono (tabela `git_worktrees`) ao gravar a aprovação e ao resolver o tenant.
4. Observação (desenho documentado em WORKSPACES.md:41): a autorização usa o Workspace do projeto, não o ativo; criar tarefa num projeto de outro Workspace é permitido ao OWNER dos dois.
5. Observação: o critério manual da revisão exige `orch_task_approve_criterion(met)` antes de a etapa seguinte iniciar.

## Pendências para homologação completa
Banner e clique de notificação em app empacotado com permissão concedida; benchmarks com 1–3 agentes, 2 Workspaces e 30 min, incluindo WebView; Canvas/Chat/Terminal/SSH reais; Windows e Linux; rodar clippy após o Codex concluir `notifications.rs`.
