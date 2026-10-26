# Arquitetura inicial

```text
Landing web / console administrativo
  ├── apps/web: Vite + TypeScript, sessão Cactos e downloads autorizados
  └── services/api: HTTP, SQLite, cookies de sessão, rate limit e métricas sanitizadas

Desktop React UI
  ├── Zustand: estado efêmero de navegação e seleção
  ├── TanStack Query: sincronização de dados do backend
  ├── @xyflow/react: layout espacial e conexões
  └── Tauri invoke: fronteira tipada com Rust

Contratos compartilhados
  └── @cactos-ide/shared-types: modelos TypeScript e schemas Zod para Git, processos, tarefas externas e agentes

Rust/Tauri
  ├── commands: API mínima exposta ao frontend
  ├── storage: SQLite via SQLx, migrations, WAL e transações
  ├── projects/workspaces: domínio persistente
  ├── permissions: validações antes de operações sensíveis
  ├── terminals/processes/agents/messaging/context/git/github
  ├── ssh: conexões persistidas sem segredo privado e teste por OpenSSH
  ├── workflows: grafo persistido, dependências e estados preparados para orquestração
  └── updater: plugin oficial condicional, endpoint HTTPS/chave pública injetados somente em release assinado e comando `update_safety` para bloquear reinício durante trabalho ativo

Integrações externas
  ├── GitHub: autorização separada via `gh`, sem captura de tokens
  ├── Task Hub: GitHub Issues/Projects v2 local; Trello/Notion via broker OAuth web e cache local normalizado
  ├── agentes: detecção e adaptadores somente onde o protocolo é comprovado
  └── e-mail webhook/OAuth/releases assinados: adaptadores configuráveis, credenciais e operação externa pendentes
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
- Trocar o projeto apenas atualiza seu timestamp; não marca sessões de agentes de outros projetos como interrompidas nem expira aprovações fora do escopo. Sessões só são encerradas por seu processo, cancelamento explícito ou inicialização após reinício da aplicação.
- Processos iniciados por ferramentas de agentes persistem `agent_session_id` na migration `0008_process_agent.sql`, permitindo atribuir histórico, logs e encerramento à sessão que iniciou o processo; processos iniciados pela UI mantêm esse campo nulo.
- A detecção inicial de porta analisa anúncios explícitos como `localhost:4173`, `127.0.0.1:3000` e `port 3000`; o health check local testa apenas `127.0.0.1` com timeout curto, enquanto projetos SSH executam o teste no loopback do host remoto via `nc` quando essa ferramenta existe, sem acessar destinos arbitrários.
- Operações Git começam no backend Rust, validam a raiz do projeto, usam `std::process::Command` com argumentos estruturados e não passam por shell; o frontend recebe status, diffs e resultado de commit através da ponte Tauri.
- Git local, GitHub CLI local e clone local usam subprocessos com stdout/stderr capturados e limite de 120 segundos; expiração retorna diagnóstico sem deixar a janela aguardando indefinidamente.
- A troca de branch valida nomes no backend e usa `git switch`; operações destrutivas como `reset --hard` e `clean` não fazem parte do contrato.
- Sincronização remota valida a branch ativa e o `origin` no backend; `pull` usa somente `--ff-only`, `fetch` usa `--all --prune` e `push` recebe branch derivada do status Git. O frontend só dispara essas operações após ação explícita do usuário.
- GitHub usa o `gh` CLI oficial, sem extração de tokens: o backend consulta `gh api user`, `gh repo list` e `gh pr list/create`, e retorna estado de autenticação, repositórios e pull requests tipados.
- Em projetos SSH, Issues GitHub são consultadas por páginas REST via `gh api` no host remoto e ações de comentário/estado usam `gh issue` no mesmo host; o desktop não executa essas operações localmente nem transporta tokens.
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
- O Chat carrega o histórico persistido de `agent_messages` por sessão, limitado a 1000 registros e sempre filtrado pelo `project_path` da sessão; o streaming apenas complementa a tela enquanto a execução está viva. Esse conteúdo permanece local e não entra na telemetria da conta Cactos.
- Cancelamento de agente mata somente o processo registrado em `AppState`; ao reiniciar a IDE, sessões `running` são marcadas `interrupted`. Retomada e escrita de agentes continuam condicionadas à autorização do Permission Engine e a adaptadores que exponham essas capacidades com segurança.
- Worktrees são criados e listados no backend com o Git CLI; o caminho pai precisa existir, o destino não pode existir e cada criação é registrada em `git_worktrees`.
- O histórico de commits usa `git log` com formato delimitado e limita a consulta a 100 itens; repositórios sem commit retornam uma lista vazia.
- O Task Hub separa conexão, container externo, vínculo com projeto/workspace e tarefa normalizada. O desktop persiste apenas cache sem tokens; GitHub/Trello/Notion passam pelo backend, que vincula o estado OAuth ao usuário Cactos, cifra tokens com AES-256-GCM e nunca devolve o segredo ao frontend. Sincronizações tratam autenticação expirada, permissão insuficiente, ausência do recurso e `429` sem criar tarefas fictícias; a reconciliação local é delimitada por conexão e container.
- Para itens de GitHub Projects v2, `status` não é confundido com o estado da Issue: a ação consulta o item, o campo single-select Status/State e a opção existente, então executa `updateProjectV2ItemFieldValue` com IDs reais. O caminho OAuth exige escopo `project`; a UI pede o valor exato e confirma antes da escrita. Se o campo/opção/item não existir, a operação falha sem alterar o provedor.
- Escritas em Issues GitHub continuam suportadas pelo adaptador local: `github_task_action` aceita apenas comentário ou estado `open/closed`, valida o número da issue e chama `gh api` com argumentos estruturados. Para conexões OAuth, `POST /api/taskhub/action` aceita apenas comentário/status com URL e escopo verificados; Trello exige `write:board:trello` e Notion usa propriedades `status/select` ou comentários pela API oficial. A UI pede confirmação antes da operação e o desktop nunca recebe tokens de provedores.
- Conflitos são derivados do status Git porcelain (`U`, `AA` e `DD`) no backend; a revisão usa o diff do arquivo e a edição Monaco já existente, mantendo a resolução sob ação explícita do usuário.
- Persistência usa IDs estáveis, timestamps UTC e foreign keys.
- O estado do editor é persistido por workspace em `editor_states`, com a lista JSON de arquivos abertos e o arquivo ativo; restauração acontece somente depois da migration e da carga do workspace.
- O diff visual carrega a versão `HEAD` com Git e mantém a versão atual como editor modificável; arquivos sem versão em `HEAD` retornam erro explícito.
- A busca global percorre arquivos de texto no backend, ignora `.git`, `node_modules`, `target`, symlinks e arquivos acima de 2 MiB, e limita a resposta a 500 ocorrências.
- `Workspace` representa um ambiente visual; `Workflow` representa um plano executável; `Session` representa uma execução viva.
- `SshConnection` guarda apenas metadados de conexão e referência a uma chave/agent já existente; senha e conteúdo de chave privada não entram no SQLite.
- Um projeto SSH usa a referência persistida `ssh://<connection_id>/<remote_absolute_path>`. Listagem, leitura e escrita de arquivos, PTY, Git, GitHub CLI, processos e agentes resolvem a conexão no SQLite e executam no host remoto com `StrictHostKeyChecking`, `BatchMode`, timeout e comandos shell-quoted; caminhos relativos rejeitam traversal. O watcher remoto usa polling limitado de snapshot e emite falha de conexão explicitamente; processos iniciados pela Cactos recebem um PID remoto controlado para encerramento direcionado enquanto a sessão local estiver viva.
- Comandos SSH não interativos aguardam no máximo 120 segundos; o teste de conexão usa limite de 10 segundos e encerra o processo local quando o prazo expira, sem deixar a UI bloqueada indefinidamente.
- `Workflow`, `WorkflowNode`, `WorkflowEdge` e `WorkflowRun` são entidades locais separadas do workspace. O executor local valida DAGs, inicia somente adaptadores com transporte comprovado (Codex/Claude/Gemini em `read-only`), transfere resultados persistidos entre dependências, limita tentativas, pausa workflows manuais e permite cancelamento. Provedores sem execução comprovada são recusados explicitamente.
- O `TerminalPane` continua montado enquanto a ferramenta fica oculta; trocar Canvas/Chat/SSH/Git não encerra o PTY. A troca de projeto ou de alvo SSH reinicia somente a sessão cujo escopo mudou.
- O `ConsoleWorkspace` mantém um ID por painel e passa `reuseRunning=false` para garantir shells independentes; ao remontar o modo, ele restaura as sessões `running` do projeto/workspace e cada `TerminalPane` reanexa somente ao ID que lhe pertence. A migration `0019_terminal_workspace_scope` preserva sessões legadas sem workspace e grava o escopo nas novas sessões. O terminal contextual do painel direito pode reusar uma sessão running do escopo selecionado.
- A detecção de ambiente é um catálogo Rust extensível. Cada item guarda somente metadados de ferramenta, versão, caminho, compatibilidade e decisão do usuário; comandos de inspeção têm timeout e não executam instaladores/scripts. Manifestos são lidos localmente ou via SSH com limite de tamanho para derivar stacks e tarefas sugeridas sem execução automática.
- Na inicialização, terminais/processos/sessões e runs de workflow que estavam `running` são reconciliados como `interrupted`, sem fingir restauração de um processo que não está no `AppState`; o histórico permanece disponível para diagnóstico e nova execução explícita.

## Web, identidade e privacidade

- A conta Cactos é uma identidade separada de GitHub e dos agentes locais. O servidor Vite local pode operar sem login; todo bundle compilado exige autenticação, e a flag `VITE_REQUIRE_CACTOS_AUTH=true` também permite exigir login durante desenvolvimento.
- A API nunca recebe código-fonte, prompts, chats, comandos, saída de terminal, tokens ou chaves SSH como telemetria. Eventos aceitos são agregados e allowlisted. No desktop, `app.first_open`, `usage.active` e `onboarding.completed` só são enviados depois do consentimento explícito do usuário, com deduplicação local por usuário/período e falha silenciosa quando a API está indisponível.
- Registro exige verificação de e-mail quando a API está em modo de conta. A entrega usa um webhook externo configurável; tokens de verificação/recuperação são armazenados somente como hash, expiram, são de uso único e nunca aparecem na resposta ou no log.
- Registro exige os aceites versionados de Termos e Privacidade; o backend grava tipo, versão, origem e timestamp em `consent_records`, sem coletar conteúdo privado do workspace.
- OAuth Google/GitHub usa Authorization Code + PKCE, estado anti-CSRF persistido com expiração, troca de tokens no backend e vinculação por `provider + subject`; sem credenciais/redirects configurados a API responde honestamente `oauth_not_configured`. O updater Tauri usa plugin oficial, chave pública e endpoint HTTPS injetados somente no build configurado; a chave privada fica no ambiente seguro do workflow manual. O console administrativo aceita TOTP por segredo de ambiente e exige MFA em produção ou quando `CACTOS_ADMIN_MFA_REQUIRED=true`; sem segredo configurado a API recusa as rotas admin com erro de configuração.
- O updater só aceita versões superiores por semver, mantém o objeto de atualização em memória até download/instalação, usa timeout de consulta/download e retry apenas na consulta automática. Notas do manifesto são renderizadas como texto sem HTML. Preferências de verificação/notificação ficam no storage local já adotado; tokens e chaves não entram nesse storage.
- Antes da instalação o frontend combina o estado de arquivos não salvos com `update_safety`, que conta terminais, processos, sessões de agentes, workflows e terminais SSH ativos no SQLite. A IDE bloqueia a instalação e não encerra processos; o usuário precisa salvar/finalizar o trabalho e tentar novamente.
- O login OAuth da IDE abre o navegador do sistema, recebe o retorno em listener loopback temporário do Tauri e troca um código descartável no backend. A Cactos não coloca client secret no binário; o token de sessão retornado ao desktop permanece apenas em memória durante a execução, e o backend aceita-o somente como Bearer para as chamadas autenticadas da sessão.
- O onboarding oferece inspeção local do VS Code pelo comando Tauri `inspect_vscode_settings`. O parser aceita JSONC e retorna apenas `editor.fontFamily`, `editor.fontSize`, `editor.tabSize`, `editor.wordWrap`, `editor.fontLigatures` e `editor.minimap.enabled`; o frontend exige confirmação antes de gravar preferências Cactos, não instala extensões e não envia o arquivo ao backend.
- O broker do Task Hub usa estado anti-CSRF, PKCE no provedor que o suporta, redirects explícitos e `CACTOS_TASKHUB_TOKEN_KEY` fora do código. `GET /api/taskhub/sync/trello|notion` devolve somente tarefas normalizadas e atualiza o estado da conexão; credenciais são removidas no disconnect.

## Persistência

O banco de desenvolvimento fica no diretório de dados da aplicação Tauri. A primeira migration cobre projetos, workspaces, painéis, conexões e configurações. A restauração do canvas usará o mesmo contrato para carregar posições e dimensões.
