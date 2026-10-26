# Progresso

Atualizado em 2026-10-23.

## Estado atual

Fase 09 — Adaptadores adicionais: em andamento. As fundações de terminal, editor e Git continuam disponíveis; o runtime Codex, o Message Bus e o primeiro Permission Engine estão integrados.

## Implementado

- Monorepo pnpm com `apps/desktop` e `packages/shared-types`.
- Frontend React + TypeScript strict + Vite.
- Tema dark-first e componentes visuais iniciais.
- Canvas com `@xyflow/react`, nós personalizados, handles, edges e minimap.
- Sidebar, painel contextual, command palette e barra de status.
- Diálogo para criar projeto.
- Shell Tauri 2 configurada.
- Backend Rust com `sqlx`, SQLite, migration inicial e modo WAL.
- Comandos Tauri para inicializar runtime, listar/criar projetos e persistir painéis.
- Carregamento do workspace inicial e restauração de painéis persistidos no canvas.
- Seletor nativo de diretório com `tauri-plugin-dialog`.
- Troca de projeto pela sidebar sem encerrar o runtime.
- Seleção explícita entre workspaces carregados do projeto.
- Ordenação de projetos recentes por `updated_at` no SQLite.
- Explorer real com navegação de diretórios e atualização.
- API Rust para listar, ler e gravar arquivos de texto dentro do projeto.
- Monaco Editor com syntax highlighting inicial, edição e salvamento.
- Abas de arquivos no editor com seleção, fechamento e preservação ao alternar ferramentas do painel.
- Persistência de abas e arquivo ativo por workspace via migration SQLite `0002_editor_state`.
- Diff visual no Monaco comparando o arquivo atual com `HEAD` a partir do Git Manager.
- Busca textual recursiva no backend com linha, coluna, preview e limite de 500 resultados; command palette abre o arquivo encontrado.
- File watcher nativo multiplataforma com `notify`, eventos Tauri e filtragem de `.git`, `node_modules` e `target`.
- Detecção de alterações externas no editor com escolha explícita entre recarregar e manter a edição local.
- Testes Rust para caminho interno e rejeição de traversal.
- Terminal Manager com `portable-pty` para shell nativo por plataforma.
- Eventos Tauri para streaming de saída, entrada bidirecional, resize e encerramento.
- Painel xterm.js integrado ao acesso rápido do workspace.
- Metadados de terminais persistidos em SQLite com histórico por projeto e estados `running`, `exited`, `terminated` e `interrupted`.
- Process Manager inicial com execução local sem shell intermediário, streaming separado de stdout/stderr, encerramento do processo filho, PID, estado, detecção de portas anunciadas pela saída e health check TCP local.
- Git Manager inicial com branch, status porcelain, stage/unstage, diff staged/não staged e commit local.
- Listagem de branches locais e troca segura com `git switch`, sem reset destrutivo.
- Git Worktrees reais: listagem via `git worktree`, criação com branch própria, validação de caminhos e migration SQLite `0004_git_worktrees`.
- Histórico recente de commits com hash, autor, data e assunto obtidos pelo Git CLI.
- Identificação de arquivos em conflito pelo status porcelain (`U`, `AA` e `DD`) e revisão direcionada no editor/diff existente.
- Sincronização Git remota com estado upstream/ahead/behind, `fetch --all --prune`, `pull --ff-only` e `push origin branch` mediante ação explícita.
- Integração GitHub via `gh` CLI oficial: detecção de instalação/autenticação, listagem de repositórios, listagem de pull requests e formulário de criação com confirmação.
- Contratos compartilhados em `@cactos-ide/shared-types` para processos, Git e GitHub, com schemas Zod aplicados às respostas da ponte Tauri.
- Testes de integração base para o runtime: todas as migrations são aplicadas em SQLite `:memory:` e o file watcher filtra diretórios gerados ou internos (`.git`, `node_modules` e `target`).
- Agent Runtime inicial: backend detecta `codex`, `claude` e `gemini` via `--version`, expõe versão, fornecedor, protocolo e capacidades; painel Agents mostra o estado de cada CLI sem simular sessões.
- Primeira sessão real de Codex: `codex exec --json` em modo `read-only`, eventos JSONL persistidos em `agent_messages`, estados em `agent_sessions`, streaming Tauri, retomada por `external_session_id` e cancelamento controlado pelo backend; o painel Agents inicia, retoma e acompanha a sessão.
- Adaptador Claude Code real: sessões `read-only` usam `plan`, `--permission-prompts none` e `Read,Glob,Grep`; sessões `workspace-write` usam stream JSON bidirecional, `--permission-prompt-tool stdio`, modo restrito e ferramentas `Read,Glob,Grep,Edit,Write`. Pedidos `can_use_tool` de escrita são mediados pelo backend, persistidos por sessão e respondidos somente após decisão explícita na UI.
- Adaptador Gemini CLI integrado: instalação do CLI oficial `@google/gemini-cli 0.65.0` em `~/.local/bin/gemini`, detecção via `--version`, argumentos headless `--output-format stream-json --approval-mode plan`, retomada por `-r`, integração ao `start_agent_runtime` e `resume_agent_runtime` no backend Rust, e seleção habilitada no painel Agents da UI.
- Persistência bidirecional de conexões e painéis no SQLite: comandos `save_workspace_connection`, `list_workspace_connections`, `delete_workspace_connection` e `delete_workspace_panel` integrados no backend Rust com testes automatizados.
- Ferramentas completas no RightPanel: implementados `NotesPane` (armazenamento de contexto/notas técnicas em SQLite `shared_context`), `TasksPane` (gerenciador de tarefas com prioridades e conclusão) e `BrowserPane` (visualizador web local com suporte a iframe, detecção de portas e navegação).
- Interatividade total do Canvas: nós do canvas agora respondem a cliques abrindo diretamente suas respectivas ferramentas (Editor, Terminal, Processos, Git, Agentes, Notas, Tarefas, Browser), menu rápido para adicionar nós de qualquer tipo, remoção de nós sincronizada com o SQLite e botão de Auto-layout em grade.
- Sidebar dinâmica: listagem real de workspaces do projeto ativo, criação de novo workspace por diálogo modal, contagem em tempo real de agentes em execução, atalhos para busca Ctrl+K e criação de projetos.
- Permission Engine inicial: perfis `supervised`, `balanced` e `controlled`, escopo `workspace-write`, aprovações persistidas, auditoria e checagem Rust antes de iniciar ou retomar agentes; `danger-full-access` é rejeitado.
- Fluxo visual de aprovação integrado ao painel Agents: o usuário pode solicitar escrita, decidir uma aprovação pendente e reutilizar o ID aprovado na próxima inicialização Codex.
- Auditoria das operações da UI integrada ao backend para gravação de arquivos, processos, Git, worktrees e criação de pull requests, sem persistir conteúdo de arquivos, mensagens de commit ou comandos completos.
- Ferramentas de agente `agent_write_file` e `agent_execute_command` com identidade de sessão, validação de sandbox, escopo do Permission Engine, aprovação vinculada ao alvo e execução real sem shell intermediário.
- Migration `0010_claude_permissions.sql` vincula cada aprovação Claude ao `request_id`, `tool_use_id` e ferramenta; a entrada de `Edit`/`Write` é persistida sem conteúdo dos arquivos. Alvos fora do projeto e ferramentas não habilitadas são negados automaticamente. `Bash` permanece indisponível para o Claude.
- Host de permissões Claude endurecido: aprovações são expiradas no encerramento/reinicialização da sessão, decisões concorrentes usam atualização condicional e eventos `Edit`/`Write` persistem apenas caminho e nomes de campos, sem conteúdo dos arquivos.
- Processos do Agent Runtime carregam `agent_session_id` no SQLite e nos contratos compartilhados, preservando a proveniência de processos iniciados por ferramentas.
- Fundação do Message Bus e Context Manager: migration `0009_messaging_context.sql`, mensagens JSON com correlação/deduplicação/limites de entrega e contexto persistido por escopo com proveniência.
- Painel Agents conectado ao Message Bus para selecionar sessões ativas, enfileirar mensagens `MESSAGE` e consultar o histórico persistido.
- Transporte Codex: despacho manual ou automático retoma uma sessão encerrada por `external_session_id`, confirma a mensagem como `delivered` somente após o spawn aceito, usa claim atômico e devolve falhas à fila até `max_attempts`.
- O painel Agents atualiza sessões e mensagens ao receber `agent-session-exit`, refletindo a transição da fila sem exigir uma ação manual.
- A inserção do Message Bus usa `ON CONFLICT DO NOTHING`, compatível com o índice parcial de `dedupe_key`; o caso foi reproduzido e coberto por teste Rust.
- Dispatcher automático validado pela janela Tauri: uma mensagem apareceu como `queued`, foi entregue como `delivered` após a saída da sessão anterior e a sessão retomada retornou `UI_CODEX_QUEUED_FIXED_OK` com eventos `thread.started`, `turn.started`, `item.completed` e `turn.completed`.
- Ícone customizado e bundle `.app` macOS gerado com sucesso.
- CI inicial para frontend e Rust.
- Documentação inicial de arquitetura, decisões e continuidade.

## Ainda não validado

- O bundle `.app` foi aberto pela janela Tauri e restaurou o canvas, o inspector e os painéis persistidos. O painel Agents detectou `codex-cli 0.156.1` e Claude Code `2.1.309`; Gemini CLI foi identificado como ausente. O início, a retomada e o dispatcher automático Codex já foram demonstrados pela UI com eventos JSONL reais.
- Fluxo manual do seletor nativo com diretório real ainda não demonstrado nesta sessão.
- Empacotamento `.dmg` falha no ambiente atual porque `hdiutil` retorna `Dispositivo não configurado`.
- LSP ainda não implementado.
- Restauração de processos vivos ainda não implementada; sessões ativas são marcadas `interrupted` ao iniciar a IDE.
- Fluxo de pull request ainda depende de um projeto com remote GitHub configurado; o repositório local atual não possui remote.
- Reinício seguro reutiliza o comando persistido; processos são iniciados em grupo próprio no Unix e com grupo novo no Windows para permitir encerramento controlado da árvore.
- PTY persistente, Gemini em sessão, gerenciamento avançado de processos, SSH, browser e workflow engine ainda não implementados. A escrita mediada do Claude está implementada para `Edit` e `Write`; execução de shell pelo Claude continua bloqueada.
- Fluxo manual do Git no `.app` ainda precisa ser demonstrado com um repositório temporário.

## Próxima tarefa

Validar pela janela Tauri o ciclo completo de escrita Claude em um projeto temporário e, depois, avançar para Gemini CLI e LSP.
