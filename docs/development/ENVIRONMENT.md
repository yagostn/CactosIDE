# Ambiente & Ferramentas

## Auditoria desta etapa

A Cactos já possuía PTY local/SSH, editor central, projetos/workspaces, Git, Canvas, Chat e adaptadores reais para Codex CLI, Claude Code e Gemini CLI. A lacuna era a descoberta unificada de runtimes, SDKs, shells, stacks e tarefas por manifesto.

## Implementado

Resolução de executáveis locais expande `PATHEXT` em cada diretório do `PATH` no Windows; macOS/Linux também consideram diretórios comuns de instalação. O CI executa testes Rust em cada runner nativo usado para produzir bundles, incluindo Windows.

- Catálogo extensível no runtime Rust para Git, `gh`, containers, Node/npm/pnpm/Yarn/Bun/Deno, Python/pip/uv/Poetry, Java/Maven/Gradle, .NET, C/C++, Go, Rust/Cargo, PHP/Composer, Ruby/Bundler, Dart/Flutter, Kotlin, Swift, shells e agentes CLI.
- Resolução por `PATH` e caminhos comuns, seguida apenas de `<executável> --version`, com processo sem stdin, limite de três segundos e encerramento em timeout.
- Contexto local e Remote SSH separados. A detecção remota usa `command -v` e versão no host remoto; não executa o CLI local em um caminho remoto.
- Leitura limitada de manifestos do projeto para React, Next.js, Vue, Nuxt, Angular, Svelte/SvelteKit, Astro, Express, NestJS, Electron, Tauri, TypeScript, Vite, Rust, Go, Python, Java/Maven/Gradle, .NET, PHP, Ruby, Dart/Flutter e containers.
- Projetos .NET são identificados por arquivos de solução `.sln` e projetos `.csproj`/`.fsproj` no nível raiz local ou remoto; a leitura é limitada a 128 KiB e gera somente sugestões, sem invocar `dotnet` nem executar targets do MSBuild.
- Configurações `vite.config.*` e `next.config.*` são coletadas no nível raiz para variantes JS/TS comuns (incluindo `.cjs`, `.mjs`, `.mts`); o detector reconhece Vite/Next.js a partir do arquivo sem importar nem executar a configuração. A leitura também cobre esses padrões em hosts SSH.
- Tarefas sugeridas de build/test/dev/instalação são prévias copiáveis. A IDE não as executa automaticamente.
- Estados `detected`, `active`, `ignored` e `configure` persistidos localmente por ambiente/projeto na migration `0016_environment_tools`.
- Configuração manual de executáveis e argumentos agora é persistida por ambiente/projeto na migration `0017_environment_item_configs`, com validação de caminho, limite de argumentos e quoting estruturado. Para Codex/Claude/Gemini, o caminho e os argumentos configurados são usados pelo adapter; CLIs `detected-only` continuam sem execução automatizada.
- Catálogo de linguagens com extensões, syntax highlighting Monaco, servidores LSP, formatadores e depuradores DAP relacionados. O snapshot distingue `syntax-only` de `lsp-available`, informa caminho/versão/contexto local ou remoto e não inicia servidores durante a inspeção.
- O editor Monaco reconhece JavaScript/TypeScript/JSX, HTML/CSS/JSON/YAML/Markdown, Python, Java, C/C++, C#, Go, Rust, PHP, Ruby, Kotlin, Swift, Dart, SQL, shells, Vue, Svelte, GraphQL e Dockerfile; capacidades sem ferramenta detectada permanecem indisponíveis. Ao selecionar um frame DAP com fonte dentro do projeto, o arquivo é aberto na aba central e o cursor é posicionado na linha recebida.
- Para linguagens com adapter configurado, o desktop inicia o servidor no ambiente do projeto ao abrir o arquivo: localmente como processo filho ou, para `ssh://`, via `ssh` no host remoto. Em ambos os casos negocia `initialize`/`initialized`, envia `didOpen`/`didChange`/`didClose`, recebe `publishDiagnostics` e oferece completion, hover, definição e renomeação via Monaco quando o servidor responder a esses métodos. O processo é encerrado ao fechar o contexto e só pode ser usado pelo projeto que o iniciou; respostas de workspace edit são aceitas apenas como edições textuais `file://` dentro da raiz do workspace, sem executar operações de arquivo não suportadas.
- OpenCode, GitHub Copilot CLI, Cursor Agent CLI e Kiro CLI podem aparecer como CLIs detectadas, mas permanecem `detected-only` até existir adaptador Cactos oficial testado. Antigravity não é declarado adaptador de execução por CLI.
- Processos de projeto usam `Command::new` com argumentos separados e um tokenizer local para aspas simples, aspas duplas e escapes; não passam por `sh -c`/`cmd /C`. Isso permite executar caminhos com espaços sem interpolação de shell e rejeita comandos com aspas ou escapes incompletos.

## Matriz de compatibilidade

| Grupo | Estado |
| --- | --- |
| Codex CLI, Claude Code, Gemini CLI | Adaptadores reais existentes; detecção local/SSH e execução via PTY/processo |
| Git, `gh`, Rust/Cargo, Node/npm/pnpm, Python | Detecção e tarefas de projeto; integrações existentes continuam responsáveis pela execução |
| Demais runtimes, SDKs e formatadores | Detecção real quando presentes; integração específica ainda não é prometida |
| LSP | Transporte JSON-RPC integrado local e via SSH para adapters allowlisted, com diagnósticos, completion, hover, definição e renomeação; a cobertura continua limitada aos servidores detectados e às capacidades que eles realmente anunciam |
| DAP | Sessão real por stdio para `debugpy` e `netcoredbg` em projetos locais e `ssh://`, com initialize/launch, breakpoints, threads, stack frames, scopes, variáveis e controles de execução; Delve TCP e CodeLLDB ainda exigem transportes/configurações não implementados |
| OpenCode/Copilot/Cursor Agent/Kiro CLI | Detecção informativa; sem execução automatizada declarada |
| Antigravity | Sem interface oficial de agente externo comprovada no runtime; não automatizado |

Nenhuma ferramenta é instalada, nenhum script de terceiros é executado durante a detecção e nenhum histórico de shell, token, prompt ou conteúdo é enviado para telemetria.

Referências oficiais consultadas para a classificação dos CLIs: [OpenCode CLI](https://dev.opencode.ai/v2/docs/cli), [GitHub Copilot CLI](https://docs.github.com/en/copilot/get-started/cli-quickstart), [Cursor CLI](https://prod.cursor.com/docs/cli/overview) e [Kiro CLI](https://kiro.dev/docs/cli/quick-start/).
