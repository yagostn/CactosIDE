# Arquitetura inicial

```text
React UI
  ├── Zustand: estado efêmero de navegação e seleção
  ├── TanStack Query: sincronização de dados do backend
  ├── @xyflow/react: layout espacial e conexões
  └── Tauri invoke: fronteira tipada com Rust

Contratos compartilhados
  └── @workflow-ide/shared-types: modelos TypeScript e schemas Zod para Git, processos, GitHub e agentes

Rust/Tauri
  ├── commands: API mínima exposta ao frontend
  ├── storage: SQLite via SQLx, migrations, WAL e transações
  ├── projects/workspaces: domínio persistente
  ├── permissions: validações antes de operações sensíveis
  └── próximos módulos: processes, terminals, agents, messaging, git, ssh, browser
```

## Fronteiras

- O frontend não executa comandos do sistema operacional diretamente.
- Caminhos recebidos pelo backend são validados antes de persistência ou execução.
- O seletor de diretório usa o plugin oficial de diálogo Tauri; a seleção apenas fornece o caminho, enquanto o backend valida a existência antes de persistir.
- A API de arquivos recebe sempre `project_path` e `relative_path`; o backend canonicaliza ambos e rejeita caminhos fora da raiz antes de ler ou gravar.
- File watchers são mantidos no `AppState` por projeto e emitem eventos Tauri com caminhos relativos; diretórios de dependências e metadados Git são filtrados no backend.
- O editor mantém conteúdo salvo e conteúdo em edição separados; uma alteração externa só atualiza automaticamente quando não há edição local pendente. Em conflito, o usuário escolhe recarregar ou manter sua versão.
- Sessões PTY vivem no `AppState` e são identificadas por UUID; saída é emitida como evento Tauri e entrada, resize e encerramento passam por comandos Rust.
- O registro persistente de terminal fica em `terminals`; o processo PTY continua vivo apenas no `AppState`. Ao reiniciar, registros `running` são marcados `interrupted` para não sugerir restauração automática.
- O Process Manager usa `std::process::Command` sem shell, fixa o diretório na raiz do projeto, mantém o processo filho no `AppState` e persiste metadados em `processes`; stdout e stderr são emitidos como eventos Tauri. Cada processo recebe um grupo próprio e o reinício usa o comando persistido.
- Processos iniciados por ferramentas de agentes persistem `agent_session_id` na migration `0008_process_agent.sql`, permitindo atribuir histórico, logs e encerramento à sessão que iniciou o processo; processos iniciados pela UI mantêm esse campo nulo.
- A detecção inicial de porta analisa anúncios explícitos como `localhost:4173`, `127.0.0.1:3000` e `port 3000`; o health check testa apenas `127.0.0.1` com timeout curto e não acessa destinos remotos.
- Operações Git começam no backend Rust, validam a raiz do projeto, usam `std::process::Command` com argumentos estruturados e não passam por shell; o frontend recebe status, diffs e resultado de commit através da ponte Tauri.
- A troca de branch valida nomes no backend e usa `git switch`; operações destrutivas como `reset --hard` e `clean` não fazem parte do contrato.
- Sincronização remota valida a branch ativa e o `origin` no backend; `pull` usa somente `--ff-only`, `fetch` usa `--all --prune` e `push` recebe branch derivada do status Git. O frontend só dispara essas operações após ação explícita do usuário.
- GitHub usa o `gh` CLI oficial, sem extração de tokens: o backend consulta `gh api user`, `gh repo list` e `gh pr list/create`, e retorna estado de autenticação, repositórios e pull requests tipados.
- O runtime valida respostas de comandos Tauri com schemas Zod do pacote compartilhado; falhas de formato são propagadas como erro de contrato e não entram no estado da UI.
- O Agent Runtime começa por um registry de adaptadores detectáveis no backend. A detecção executa somente `<cli> --version`, sem shell e sem login automático; capacidades e protocolo são exibidos como metadados, enquanto sessões só serão habilitadas por adaptadores com execução headless e eventos estruturados comprovados.
- Os contratos atuais dos CLIs seguem suas interfaces oficiais: Codex `codex exec --json`, Claude Code `claude -p --output-format stream-json` e Gemini CLI `gemini -p --output-format stream-json`. A presença do executável não representa autenticação nem uma sessão ativa.
- A primeira sessão implementada usa Codex em `read-only`: o Rust inicia o processo com argumentos estruturados e `current_dir` no projeto, lê JSONL de stdout, persiste eventos em `agent_messages`, atualiza `agent_sessions` e emite `agent-event`. O processo nunca recebe flags de bypass de aprovação ou sandbox.
- A retomada usa somente `external_session_id` emitido pelo Codex, registra a nova mensagem do usuário como evento persistente e inicia `codex exec resume`; não há inferência de IDs nem leitura de arquivos de sessão privados.
- O subcomando Codex `resume` não recebe `--sandbox`; o adaptador valida que a solicitação preserve o sandbox persistido na sessão e envia somente as opções suportadas por `codex exec resume --help`.
- Claude Code usa `stream-json`. Em `read-only`, roda em modo `plan` com `--permission-prompts none` e `Read,Glob,Grep`. Em `workspace-write`, o canal é bidirecional e usa `--permission-prompt-tool stdio`, `--restricted` e `Read,Glob,Grep,Edit,Write`; eventos `control_request/can_use_tool` viram aprovações persistidas, e a decisão é devolvida como `control_response`. O backend valida o alvo antes de expor a aprovação e nunca habilita `Bash` nessa modalidade.
- O Permission Engine mantém perfil (`supervised`, `balanced` ou `controlled`) e escopos por projeto em `permissions`. `read-only` é permitido; `workspace-write` só passa com escopo controlado ou aprovação persistida; `danger-full-access` é rejeitado. Decisões e tentativas são registradas em `approvals` e `audit_events`.
- A UI acessa permissões somente por comandos Tauri tipados. A autorização é repetida no Rust antes de iniciar ou retomar o processo, portanto alterar a interface não contorna a política.
- Operações iniciadas explicitamente pelo usuário para gravar arquivos, iniciar ou encerrar processos, trocar branch, sincronizar Git, criar worktrees e abrir pull requests geram eventos `audit_events` com ator `user`. Os detalhes registrados evitam conteúdo de arquivos, mensagens de commit e comandos completos que possam conter segredos.
- As ferramentas `agent_write_file` e `agent_execute_command` recebem `session_id`, validam a sessão ativa, exigem sandbox `workspace-write` e chamam o Permission Engine para o escopo correspondente antes de tocar no sistema. Uma aprovação persistida fica vinculada ao projeto, sessão, ação e alvo; a auditoria das ações da UI não substitui essa autorização.
- O Message Bus persiste mensagens em `message_bus_messages` com tipo enumerado, correlação, deduplicação opcional, destinatário, tentativas limitadas e estados `queued`, `delivered`, `failed` e `cancelled`; o payload é JSON e nunca é tratado como comando.
- O Context Manager persiste artefatos em `shared_context` com escopo (`project`, `team`, `task` ou `agent`), tipo, conteúdo e `source_refs`; consultas podem restringir o contexto antes de uma futura montagem de prompt.
- O painel Agents usa o Message Bus para enfileirar mensagens do usuário para sessões ativas e mostrar o histórico. O transporte Codex despacha uma mensagem `queued` por `codex exec resume --json` quando a sessão anterior terminou e possui `external_session_id`; a fila não injeta texto em uma execução ainda ativa. O watcher tenta a próxima mensagem após conclusão, com claim atômico e retry limitado por `max_attempts`.
- Cancelamento de agente mata somente o processo registrado em `AppState`; ao reiniciar a IDE, sessões `running` são marcadas `interrupted`. Retomada e escrita de agentes continuam condicionadas à autorização do Permission Engine e a adaptadores que exponham essas capacidades com segurança.
- Worktrees são criados e listados no backend com o Git CLI; o caminho pai precisa existir, o destino não pode existir e cada criação é registrada em `git_worktrees`.
- O histórico de commits usa `git log` com formato delimitado e limita a consulta a 100 itens; repositórios sem commit retornam uma lista vazia.
- Conflitos são derivados do status Git porcelain (`U`, `AA` e `DD`) no backend; a revisão usa o diff do arquivo e a edição Monaco já existente, mantendo a resolução sob ação explícita do usuário.
- Persistência usa IDs estáveis, timestamps UTC e foreign keys.
- O estado do editor é persistido por workspace em `editor_states`, com a lista JSON de arquivos abertos e o arquivo ativo; restauração acontece somente depois da migration e da carga do workspace.
- O diff visual carrega a versão `HEAD` com Git e mantém a versão atual como editor modificável; arquivos sem versão em `HEAD` retornam erro explícito.
- A busca global percorre arquivos de texto no backend, ignora `.git`, `node_modules`, `target`, symlinks e arquivos acima de 2 MiB, e limita a resposta a 500 ocorrências.
- `Workspace` representa um ambiente visual; `Workflow` representa um plano executável; `Session` representa uma execução viva.

## Persistência

O banco de desenvolvimento fica no diretório de dados da aplicação Tauri. A primeira migration cobre projetos, workspaces, painéis, conexões e configurações. A restauração do canvas usará o mesmo contrato para carregar posições e dimensões.
