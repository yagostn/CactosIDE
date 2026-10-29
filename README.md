# Cactos IDE

IDE desktop **local-first** para desenvolvimento de software com múltiplos agentes de IA. Reúne num só lugar um canvas espacial, editor Monaco, terminais reais (PTY), Git, GitHub, SSH remoto, orquestração de agentes (Codex, Claude Code, Gemini CLI e outros) e integrações com gerenciadores de tarefas, sem enviar código, prompts ou saída de terminal para servidores da Cactos.

> **Estado:** pré-lançamento. A versão atual do app desktop é a `0.1.2`, gerada como build de **QA** apontada para a API de staging. Ainda não existe release pública assinada. Veja [Estado do projeto e limitações](#estado-do-projeto-e-limitações).

----

## Sumário

- [Visão geral](#visão-geral)
- [Funcionalidades](#funcionalidades)
- [Arquitetura](#arquitetura)
- [Stack](#stack)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Pré-requisitos](#pré-requisitos)
- [Primeiros passos](#primeiros-passos)
- [Scripts disponíveis](#scripts-disponíveis)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Testes e qualidade](#testes-e-qualidade)
- [Build, CI e releases](#build-ci-e-releases)
- [Segurança e privacidade](#segurança-e-privacidade)
- [Estado do projeto e limitações](#estado-do-projeto-e-limitações)
- [Documentação](#documentação)
- [Contribuindo](#contribuindo)
- [Licença](#licença)

---

## Visão geral

A Cactos IDE é um monorepo pnpm com três peças:

| Peça                | Pasta                   | O que é                                                                                                  |
| ------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------- |
| **Desktop**         | `apps/desktop`          | A IDE. Shell Tauri 2 com frontend React/TypeScript e runtime Rust (arquivos, PTY, Git, agentes, SQLite). |
| **Landing + admin** | `apps/web`              | Landing page pública, cadastro/login, downloads autorizados e o console administrativo (rota `/admin`).  |
| **API**             | `services/api`          | Serviço Node.js de identidade, sessões, OAuth, downloads, telemetria mínima, administração e Task Hub.   |
| **Contratos**       | `packages/shared-types` | Tipos TypeScript e schemas Zod compartilhados entre o frontend desktop e o runtime.                      |

O desktop funciona sobre os diretórios reais do usuário (locais ou em hosts SSH) e guarda seu estado num SQLite local. A API existe para a conta Cactos, downloads e integrações OAuth; ela **nunca** recebe código-fonte, prompts, chats, comandos, saída de terminal, tokens ou chaves SSH.

Três conceitos são mantidos separados em todo o código:

- **Workspace**: um ambiente visual (canvas, painéis, abas abertas).
- **Workflow**: um plano executável (grafo de etapas com dependências).
- **Session**: uma execução viva (terminal, processo ou agente).

---

## Funcionalidades

### Projetos, workspaces e canvas

- Projetos a partir de diretórios locais, de clone (local ou remoto via SSH) ou de pastas em hosts SSH.
- Vários workspaces por projeto, com projetos recentes ordenados e troca sem reiniciar o runtime.
- Canvas espacial com `@xyflow/react`: nós de terminal (PTY), notas, tarefas, texto, desenho, anexos, navegador, Git, checkpoints, tarefas externas e orquestração, com conexões, minimap e posições persistidas.
- Command palette, busca global, sidebar de projetos, painel direito contextual e barra de status.
- Onboarding em cinco etapas, retomável, com aceite de Termos/Privacidade, importação opcional das preferências do VS Code (fonte, tamanho, tab, word wrap, ligaduras e minimap, com prévia e confirmação) e tour pelo Canvas, Terminal e Chat.

### Editor e arquivos

- Explorer real, operações de arquivo e busca por nome e por conteúdo (ignora `.git`, `node_modules`, `target`, symlinks e arquivos acima de 2 MiB).
- Monaco Editor com abas persistidas por workspace e syntax highlighting para JS/TS/JSX, HTML/CSS/JSON/YAML/Markdown, Python, Java, C/C++, C#, Go, Rust, PHP, Ruby, Kotlin, Swift, Dart, SQL, shells, Vue, Svelte, GraphQL e Dockerfile.
- File watcher nativo (`notify`) com proteção contra sobrescrita silenciosa: se o arquivo mudar fora da IDE enquanto há edição local, o usuário escolhe recarregar ou manter a sua versão.
- Diff visual contra o `HEAD`.
- **LSP** (local e via SSH) para servidores allowlisted detectados: diagnósticos, completion, hover, definição e renomeação.
- **DAP** (local e via SSH) para `debugpy` e `netcoredbg`: breakpoints, threads, stack frames, scopes, variáveis e controles de execução.

### Terminais e processos

- Terminais reais com `portable-pty` + xterm.js, vários por workspace, que continuam vivos ao trocar de modo (Canvas/Chat/Git/SSH).
- Metadados de terminal persistidos em SQLite, incluindo código de saída; sessões que estavam `running` quando a IDE fechou são marcadas como `interrupted`, sem fingir restauração.
- Process Manager sem shell intermediário: logs em streaming, PID, estado, reinício, encerramento do grupo de subprocessos (Unix e Windows), detecção de portas anunciadas e health check TCP no loopback.
- Descoberta de portas TCP em escuta no host e encerramento seguro, que exige PID e assinatura do processo e protege processos do sistema, de outros usuários e da própria IDE.

### Git, GitHub e checkpoints

- Status, diff staged/não staged, stage/unstage (inclusive por hunk), commit, histórico recente, branches (`git switch`) e indicação de conflitos com abertura direta no editor.
- Sincronização remota explícita: `fetch --all --prune`, `pull --ff-only` e `push` para o `origin`, com indicadores de upstream/ahead/behind.
- **Git Worktrees** reais, com branch própria.
- **Checkpoints**: snapshots do diretório de trabalho gravados como árvores Git em `refs/cactos/checkpoints/<id>`, sem criar commit, sem mexer no índice nem no histórico do usuário. Restaurar sempre cria antes um checkpoint "antes de restaurar". Conflitos entre branches/worktrees são simulados com `git merge-tree --write-tree` sem alterar nada.
- GitHub via `gh` oficial: estado de autenticação, repositórios, pull requests e criação confirmada de PR. A IDE não extrai tokens do `gh`.
- Operações destrutivas como `reset --hard` e `clean` não fazem parte do contrato.

### Agentes de IA

- **Adaptadores de execução** headless para três CLIs, seguindo as interfaces oficiais de cada fornecedor:

  | Agente      | Protocolo                               | Observações                                                                                                            |
  | ----------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
  | Codex CLI   | `codex exec --json` (JSONL)             | Sessões, retomada por `external_session_id` e despacho automático de mensagens enfileiradas.                           |
  | Claude Code | `claude -p --output-format stream-json` | `read-only` com `Read,Glob,Grep`; escrita mediada pelo host via canal `stdio`, com aprovação por chamada e sem `Bash`. |
  | Gemini CLI  | `gemini -p --output-format stream-json` | Adaptador integrado; validação com prompt real depende de autenticação configurada.                                    |

- **Outros agentes** do catálogo (GitHub Copilot CLI, Cursor Agent CLI, Kiro CLI, Antigravity, OpenCode, Grok CLI, Qwen Code, Trae Agent) são detectados e podem ser abertos em terminal; não são orquestrados automaticamente enquanto não houver adaptador testado.
- Detecção executa apenas `<cli> --version`, sem login automático. Presença do executável não é tratada como autenticação.
- **Permission Engine** por projeto, com perfis `supervised`, `balanced` e `controlled`: `read-only` é permitido, `workspace-write` exige escopo controlado ou aprovação persistida e `danger-full-access` é rejeitado. A autorização é repetida no Rust antes de iniciar ou retomar qualquer processo; alterar a interface não contorna a política.
- **Message Bus** e **Context Manager** persistentes: mensagens tipadas com deduplicação e retry limitado, e contexto compartilhado com escopo (`project`, `team`, `task`, `agent`) e proveniência.
- **Orquestração**: supervisor que propõe um plano (sempre um rascunho validado; comandos sugeridos por IA nunca rodam sozinhos), tarefas com dependências sem ciclos, execução simultânea em worktrees isolados, critérios de conclusão verificados por **evidência** (nunca porque o agente "disse que acabou"), revisão e integração.
- Workflows locais (DAG) com etapas, papéis, contexto autorizado, permissões, critérios de sucesso, limite de tentativas, pausa manual e cancelamento.
- Chat com histórico persistido por sessão, seletor de agente e de modelo, anexos de imagem e mensagens de voz.
- Uso/cota na barra de status: Codex lido dos eventos `token_count` que a própria CLI grava em disco; Claude somente com consentimento explícito.

### MCP Hub

- Registro central de servidores MCP com teste de handshake real (stdio e Streamable HTTP).
- Importação das configurações do Claude Code (`~/.claude.json`) e do Codex (`~/.codex/config.toml`) com segredos mascarados na prévia, e sincronização de volta somente após confirmação, com backup e restauração.
- Valores secretos (env/headers) ficam no cofre do sistema operacional; o registro (`mcp-hub.json`) guarda só dados não secretos.
- Entrega dos MCPs às sessões **sem alterar a configuração global** dos agentes: Claude Code recebe `--mcp-config` (arquivo `0600`) e Codex recebe overrides `-c mcp_servers.*`.

### Task Hub

- Tarefas externas normalizadas em Lista, Kanban e "Minhas tarefas", com ponte explícita para o workflow ativo.
- GitHub Issues e Projects v2 (via `gh` local/remoto ou OAuth), Trello e Notion via broker OAuth na API; Linear e Jira Cloud como conectores condicionais.
- Escritas limitadas a comentário e mudança de status, sempre com confirmação. Tokens de provedores são cifrados na API (AES-256-GCM) e nunca chegam ao desktop.

### Remote SSH

- Conexões SSH persistidas apenas como metadados e referência a uma chave/agent existente; senha e chave privada não entram no SQLite.
- Projetos `ssh://<connection_id>/<caminho>`: arquivos, PTY, Git, `gh`, processos, agentes, LSP e DAP executam no host remoto com `StrictHostKeyChecking`, `BatchMode`, timeouts e argumentos com quoting.
- Watcher remoto por polling de snapshot e reconexão explícita do terminal.

### Ambiente & Ferramentas

- Catálogo extensível no Rust que detecta Git, `gh`, containers, Node/npm/pnpm/Yarn/Bun/Deno, Python/pip/uv/Poetry, Java/Maven/Gradle, .NET, C/C++, Go, Rust/Cargo, PHP/Composer, Ruby/Bundler, Dart/Flutter, Kotlin, Swift, shells e CLIs de agentes, localmente ou via SSH.
- Leitura limitada de manifestos para identificar stacks (React, Next.js, Vue, Angular, Svelte, Astro, NestJS, Tauri, Vite e outros) e sugerir tarefas de build/test/dev como prévias copiáveis. **Nada é instalado ou executado automaticamente.**

### Navegador, voz e mídia

- Navegador no canvas com janelas WebView reais e perfis de armazenamento `isolated`, `workspace` ou `global`. Páginas externas nunca recebem acesso ao IPC do app; só `http(s)` é aceito, e `http` apenas para loopback/`.local`.
- Anexos de imagem e áudio cujo tipo é decidido pela assinatura do arquivo (magic bytes), captura de tela e transcrição apenas com motor local. Os arquivos ficam em disco com permissão `0600` e nada sai da máquina.

### Conta Cactos e atualizações

- Login por e-mail/senha ou OAuth Google/GitHub (Authorization Code + PKCE) pelo navegador do sistema, com retorno via callback loopback temporário.
- Sessão do desktop no cofre nativo (Keychain/Credential Manager/Secret Service) quando disponível; caso contrário, apenas em memória.
- Updater Tauri oficial, ativo somente em builds assinados. A instalação é bloqueada enquanto houver arquivos não salvos, terminais, processos, agentes, workflows ou sessões SSH ativos.

---

## Arquitetura

```text
Landing web / console administrativo
  ├── apps/web: Vite + React, sessão Cactos e downloads autorizados
  └── services/api: node:http, SQLite ou PostgreSQL, cookies de sessão, rate limit e métricas sanitizadas

Desktop React UI (apps/desktop/src)
  ├── Zustand: estado efêmero de navegação e seleção
  ├── TanStack Query: sincronização de dados do backend
  ├── @xyflow/react: canvas espacial e conexões
  └── Tauri invoke: fronteira tipada com o Rust (respostas validadas com Zod)

Contratos compartilhados
  └── @cactos-ide/shared-types: modelos TypeScript e schemas Zod

Runtime Rust/Tauri (apps/desktop/src-tauri)
  ├── commands: API mínima exposta ao frontend
  ├── storage: SQLite via SQLx, migrations, WAL e transações
  ├── projects/workspaces, permissions, audit
  ├── terminals, processes, git, github, ssh, lsp, dap
  ├── agents, messaging, context, workflows, orquestração (orch_*)
  ├── mcp_hub / mcp_inject, checkpoints, browser, media
  └── updater: plugin oficial condicional + `update_safety`

Integrações externas
  ├── GitHub: via `gh`, sem captura de tokens
  ├── Task Hub: GitHub local; Trello/Notion/Linear/Jira via broker OAuth da API
  └── Agentes: adaptadores somente onde o protocolo headless foi comprovado
```

### Fronteiras principais

- **O frontend não executa comandos do sistema operacional.** Arquivos, banco, processos e credenciais passam por comandos e eventos Tauri implementados em Rust (ADR-002).
- **Caminhos são validados no backend.** A API de arquivos recebe `project_path` e `relative_path`, canonicaliza os dois e recusa qualquer coisa fora da raiz do projeto.
- **Processos sem shell.** Git, `gh`, processos de projeto e agentes usam `std::process::Command` com argumentos estruturados e timeouts; nada passa por `sh -c` ou `cmd /C`.
- **Contratos verificados.** Respostas do runtime são validadas com schemas Zod; falhas de formato viram erro de contrato e não entram no estado da UI.
- **Persistência honesta.** IDs estáveis, timestamps UTC, foreign keys. Na inicialização, terminais, processos, sessões e runs que estavam `running` viram `interrupted`.

O banco local fica no diretório de dados da aplicação Tauri (identificador `dev.workflowide.desktop`). As migrations estão em [`apps/desktop/src-tauri/migrations`](apps/desktop/src-tauri/migrations) e são aplicadas na inicialização.

Detalhes em [`docs/architecture/ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md) e decisões em [`docs/architecture/DECISIONS.md`](docs/architecture/DECISIONS.md).

---

## Stack

| Camada            | Tecnologias                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop (UI)      | React 19, TypeScript 5.9 (strict), Vite 7, Tailwind CSS 4, Zustand, TanStack Query, `@xyflow/react`, Monaco Editor, xterm.js, Radix UI, Zod         |
| Desktop (runtime) | Rust (edição 2021, MSRV 1.85), Tauri 2, Tokio, SQLx + SQLite (WAL), `portable-pty`, `notify`, `keyring`, plugins Tauri dialog/process/shell/updater |
| Landing + admin   | React 19, Vite 7, Tailwind CSS 4, Framer Motion, GSAP, Radix UI                                                                                     |
| API               | Node.js ≥ 24 com `node:http` puro, SQLite (padrão) ou PostgreSQL (`pg`), testes com `node --test` e PGlite                                          |
| Ferramentas       | pnpm 10.28, Prettier, ESLint 9, Vitest 3 + Testing Library, `cargo fmt`/`clippy`, GitHub Actions                                                    |

---

## Estrutura do repositório

```text
.
├── apps/
│   ├── desktop/                 # A IDE
│   │   ├── src/                 # Frontend React
│   │   │   ├── components/      # canvas, chat, terminal, right-panel, settings, orchestrator, layout...
│   │   │   ├── lib/             # clientes do runtime, utilitários e lógica testável
│   │   │   ├── startup/         # splash, onboarding, personalização e home
│   │   │   ├── stores/          # stores Zustand
│   │   │   └── styles/
│   │   ├── src-tauri/           # Runtime Rust
│   │   │   ├── src/             # lib.rs (comandos principais) + módulos (orch_*, mcp_*, checkpoints, media...)
│   │   │   ├── migrations/      # migrations SQLite (0001_initial ... 0022_orchestration)
│   │   │   ├── capabilities/    # permissões Tauri por janela
│   │   │   └── tauri.conf.json
│   │   └── .env.example
│   └── web/                     # Landing page e console administrativo (/admin)
├── services/
│   └── api/                     # API Node.js (src/, migrations/, scripts/, Procfile, app.json)
├── packages/
│   └── shared-types/            # Tipos e schemas Zod compartilhados
├── scripts/                     # dev, ambiente e release (Node, multiplataforma)
├── docs/                        # arquitetura, desenvolvimento, funcionalidades, integrações, deploy, segurança
├── reports/                     # auditorias e evidências de QA
├── .github/workflows/           # ci.yml e release.yml
├── rust-toolchain.toml
└── pnpm-workspace.yaml
```

Mapa completo de responsabilidades em [`docs/architecture/MONOREPO_STRUCTURE.md`](docs/architecture/MONOREPO_STRUCTURE.md).

---

## Pré-requisitos

**Todos os sistemas**

- Node.js **24** ou superior (exigido pela API e usado no CI).
- pnpm **10.28** (`corepack enable` usa a versão fixada em `packageManager`).
- Rust stable via `rustup`, com `rustfmt` e `clippy` (o `rust-toolchain.toml` cuida disso). MSRV: 1.85.

**macOS**

- Xcode ou Xcode Command Line Tools (`xcode-select --install`).

**Linux** (Debian/Ubuntu)

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev libdbus-1-dev patchelf
```

**Windows**

- Pré-requisitos do Tauri 2 para Windows (Microsoft C++ Build Tools e WebView2).

**Opcionais** (a IDE detecta o que estiver instalado): `git`, GitHub CLI (`gh`), Codex CLI, Claude Code, Gemini CLI, servidores LSP, `debugpy`/`netcoredbg` e PostgreSQL local.

---

## Primeiros passos

### 1. Instalar e preparar o ambiente

```bash
pnpm install
pnpm env:init    # cria apps/desktop/.env.local, apps/web/.env.local e services/api/.env (só o que falta)
pnpm env:check   # valida a configuração offline, sem imprimir segredos
```

O `env:init` nunca sobrescreve arquivos existentes e gera chaves de criptografia locais aleatórias.

### 2. Subir a API local

```bash
pnpm dev:api:sqlite      # API em http://127.0.0.1:8787, banco em services/api/data/
# ou
pnpm dev:api:postgres    # exige DATABASE_URL apontando para um Postgres LOCAL
```

Para ter um usuário sem configurar e-mail, defina em `services/api/.env`:

```dotenv
CACTOS_BOOTSTRAP_ADMIN_EMAIL=admin@exemplo.local
CACTOS_BOOTSTRAP_ADMIN_PASSWORD=uma-senha-com-8-ou-mais
```

e reinicie a API. O admin nasce verificado e a senha nunca é redefinida em reinícios.

### 3. Abrir a IDE ou a landing

Em outro terminal:

```bash
pnpm dev:desktop:local   # janela Tauri apontando para a API local
pnpm dev:web:local       # landing em http://localhost:5173 e admin em /admin
```

As variantes `dev:desktop:staging` e `dev:web:staging` apontam para a API de staging. O valor injetado por esses scripts tem prioridade sobre o `.env.local`, então não é preciso editar arquivos para alternar.

### Outros modos

| Comando                                       | O que faz                                                                                               |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                    | Só o frontend desktop no navegador (porta 1420). Útil para trabalho visual; não executa comandos Tauri. |
| `pnpm --filter @cactos-ide/desktop tauri dev` | Janela Tauri usando as variáveis do `.env.local`.                                                       |
| `pnpm --filter @cactos-ide/web dev`           | Landing/admin isolada.                                                                                  |

### Portas de desenvolvimento

| Serviço              | Porta                       |
| -------------------- | --------------------------- |
| Desktop (Vite/Tauri) | 1420                        |
| Landing/admin (Vite) | 5173 (5174/5175 se ocupada) |
| API                  | 8787 (`CACTOS_API_PORT`)    |

---

## Scripts disponíveis

Executados na raiz do monorepo:

| Script                        | Descrição                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `pnpm dev`                    | Frontend desktop no navegador (Vite).                                          |
| `pnpm dev:desktop:local`      | Desktop Tauri + API local.                                                     |
| `pnpm dev:desktop:staging`    | Desktop Tauri + API de staging.                                                |
| `pnpm dev:web:local`          | Landing/admin + API local.                                                     |
| `pnpm dev:web:staging`        | Landing/admin + API de staging.                                                |
| `pnpm dev:api:sqlite`         | API com SQLite.                                                                |
| `pnpm dev:api:postgres`       | API com PostgreSQL local (recusa bancos remotos).                              |
| `pnpm env:init`               | Cria os arquivos de ambiente que faltam.                                       |
| `pnpm env:check`              | Valida a configuração (`--target desktop\|web\|api`, `--mode local\|staging`). |
| `pnpm env:test`               | Testes dos scripts de ambiente.                                                |
| `pnpm build`                  | Build do frontend desktop (`tsc -b && vite build`).                            |
| `pnpm web:build`              | Build da landing/admin.                                                        |
| `pnpm test`                   | Testes Vitest do desktop.                                                      |
| `pnpm lint`                   | ESLint do desktop (zero warnings).                                             |
| `pnpm api:check`              | Checagem de sintaxe dos módulos da API.                                        |
| `pnpm api:test`               | Testes da API (SQLite + PostgreSQL via PGlite).                                |
| `pnpm format`                 | Prettier em todo o repositório.                                                |
| `pnpm release:check`          | `api:check` + `api:test`.                                                      |
| `pnpm release:config:test`    | Testes do gerador de configuração Tauri de release.                            |
| `pnpm release:tauri-config`   | Gera a configuração Tauri de release.                                          |
| `pnpm release:metadata`       | Gera checksums e metadados de artefatos.                                       |
| `pnpm release:metadata:merge` | Junta metadados de várias plataformas.                                         |
| `pnpm release:manifest:check` | Valida o manifesto de releases.                                                |
| `pnpm release:updater:check`  | Valida o manifesto do updater.                                                 |

Build nativo local (não assina nem publica):

```bash
pnpm --filter @cactos-ide/desktop tauri build
```

---

## Variáveis de ambiente

> **Variáveis `VITE_*` são públicas**: entram no código entregue ao usuário. Nunca coloque nelas client secrets, `DATABASE_URL`, senhas ou chaves. O `pnpm env:check` falha se encontrar algo assim.

As essenciais:

| Variável                                                            | Onde                       | Para quê                                                               |
| ------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------- |
| `VITE_CACTOS_API_URL`                                               | `apps/desktop`, `apps/web` | Origem da API. Sem ela, o login fica desativado.                       |
| `VITE_REQUIRE_CACTOS_AUTH`                                          | `apps/desktop`             | `true` exige login no servidor Vite. Bundles compilados sempre exigem. |
| `CACTOS_API_PORT`                                                   | `services/api`             | Porta da API (padrão 8787).                                            |
| `DATABASE_URL`                                                      | `services/api`             | Usa PostgreSQL em vez de SQLite. **Secreta.**                          |
| `CACTOS_BOOTSTRAP_ADMIN_EMAIL` / `CACTOS_BOOTSTRAP_ADMIN_PASSWORD`  | `services/api`             | Cria o administrador inicial.                                          |
| `CACTOS_TASKHUB_TOKEN_KEY`                                          | `services/api`             | Chave (32 bytes) que cifra tokens do Task Hub. **Secreta.**            |
| `CACTOS_{GOOGLE,GITHUB,...}_{CLIENT_ID,CLIENT_SECRET,REDIRECT_URI}` | `services/api`             | Credenciais OAuth. Sem elas a API responde `oauth_not_configured`.     |

O inventário completo, os callbacks OAuth, a configuração de e-mail (Resend ou webhook) e uma tabela de solução de problemas estão em [`docs/development/ENVIRONMENT_SETUP.md`](docs/development/ENVIRONMENT_SETUP.md). Os modelos ficam em `apps/desktop/.env.example`, `apps/web/.env.example` e `services/api/.env.example`.

---

## Testes e qualidade

```bash
# Frontend desktop
pnpm test
pnpm lint
pnpm build

# Landing e API
pnpm web:build
pnpm api:check
pnpm api:test

# Scripts de ambiente e release
pnpm env:test
pnpm release:config:test

# Runtime Rust (em apps/desktop/src-tauri; requer o build do frontend antes)
cd apps/desktop/src-tauri
cargo fmt --check
cargo check
cargo test
cargo clippy --all-targets --all-features -- -D warnings
```

A suíte Vitest do desktop roda em jsdom e consome bastante memória. Em máquinas com pouca RAM, prefira rodar só os arquivos relacionados à mudança (`pnpm --filter @cactos-ide/desktop exec vitest run <arquivo>`) e limitar workers.

---

## Build, CI e releases

### CI (`.github/workflows/ci.yml`)

Roda em push para `main` e em pull requests:

| Job             | O que faz                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `frontend`      | Lint, testes e build do desktop.                                                                 |
| `web-api`       | Build da landing, `api:check`, `api:test` e `release:config:test`.                               |
| `rust`          | `cargo fmt --check`, `check`, `test` e `clippy -D warnings` no Linux.                            |
| `tauri-bundles` | Testes Rust e bundles por plataforma, com checksums e metadados publicados como artefatos de CI. |

Matriz de bundles:

| Plataforma | Arquitetura | Formatos         |
| ---------- | ----------- | ---------------- |
| macOS      | arm64, x64  | `.app`, `.dmg`   |
| Windows    | x64         | NSIS             |
| Linux      | x64         | AppImage, `.deb` |

Os artefatos de CI são builds de QA ligados à API de staging.

### Release assinada (`.github/workflows/release.yml`)

Workflow **manual** (`workflow_dispatch`) que compila artefatos assinados por plataforma. Ele **não** cria release pública, não faz deploy e não atualiza o endpoint do updater. Exige os secrets Apple (Developer ID e notarização) para macOS e valida `codesign`, Gatekeeper e stapling; a assinatura Authenticode no Windows é opcional até um certificado ser provisionado. A chave privada do updater fica apenas nos secrets do CI.

Detalhes em [`docs/deployment/RELEASES.md`](docs/deployment/RELEASES.md). O deploy da API de staging no Heroku é manual e está descrito em [`docs/deployment/HEROKU.md`](docs/deployment/HEROKU.md).

---

## Segurança e privacidade

- **Nada de conteúdo de trabalho sai da máquina.** A API nunca recebe código, prompts, chats, comandos, saída de terminal, tokens ou chaves SSH.
- **Telemetria opt-in.** No desktop, eventos de adoção (`app.first_open`, `usage.active`, `onboarding.completed`) só são enviados após consentimento explícito. Na API, eventos passam por allowlist e metadados sanitizados.
- **Segredos fora do frontend.** Tokens de provedores ficam cifrados na API; segredos do MCP Hub e a sessão do desktop vão para o cofre do sistema operacional; chaves SSH nunca entram no SQLite.
- **Agentes sob política.** Nenhum agente recebe flags de bypass de sandbox ou de aprovação. Escritas passam pelo Permission Engine e geram registros em `approvals` e `audit_events`.
- **Ações explícitas.** Pull, push, troca de branch, PRs, sincronização de tarefas externas e restauração de checkpoints só acontecem por ação do usuário. Operações da UI que alteram estado são auditadas sem registrar conteúdo sensível.
- **API endurecida.** Senhas com `scrypt`, cookies `HttpOnly`, verificação de e-mail, tokens de uso único armazenados como hash, rate limit global e de login, OAuth com PKCE e estado anti-CSRF, MFA (TOTP) obrigatório para administradores em produção.
- **Navegador isolado.** Janelas do navegador do canvas não têm acesso ao IPC do app.

Política de divulgação de vulnerabilidades em [`SECURITY.md`](SECURITY.md). Detalhes da API em [`docs/security/WEB_BACKEND.md`](docs/security/WEB_BACKEND.md).

---

## Estado do projeto e limitações

O projeto só considera uma capacidade concluída quando há implementação no código **e** validação reproduzível. O que depende de credenciais, serviços externos ou ambientes que ainda não foram exercitados fica registrado como pendente.

Pendências importantes hoje:

- Release pública, assinatura/notarização macOS, Authenticode Windows e o updater assinado ainda não foram validados ponta a ponta.
- A validação ponta a ponta em Windows e Linux ainda depende dos runners e ambientes do mantenedor.
- OAuth externo (Google, GitHub, Trello, Notion, Linear, Jira) depende de clientes e redirects reais configurados.
- LSP e DAP precisam de validação com servidores reais instalados; Delve (TCP) e CodeLLDB ainda não são iniciados.
- Gemini CLI depende de autenticação configurada para validação com prompt real.
- Processos e PTYs não são restaurados após reiniciar a IDE; ficam como `interrupted`.
- O canal beta e o download automático de atualizações estão desativados por decisão explícita.
- Transcrição de voz depende da API de reconhecimento do WebView/sistema ou de um motor local configurado.

Onde acompanhar:

- [`docs/features/PROGRESS.md`](docs/features/PROGRESS.md): o que está implementado, o que falta validar e o registro recente.
- [`docs/features/KNOWN_ISSUES.md`](docs/features/KNOWN_ISSUES.md): problemas conhecidos.
- [`docs/development/NEXT_STEPS.md`](docs/development/NEXT_STEPS.md): próximos passos.
- [`docs/features/MASTER_PLAN.md`](docs/features/MASTER_PLAN.md): sequência de entrega.
- [`reports/audits/AUDIT_2026-10-24.md`](reports/audits/AUDIT_2026-10-24.md): auditoria de escopo.
- [`CHANGELOG.md`](CHANGELOG.md): histórico de mudanças.

---

## Documentação

| Área            | Documentos                                                                                                                                                                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Arquitetura     | [`ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md), [`DECISIONS.md`](docs/architecture/DECISIONS.md), [`MONOREPO_STRUCTURE.md`](docs/architecture/MONOREPO_STRUCTURE.md)                                                                       |
| Desenvolvimento | [`SETUP.md`](docs/development/SETUP.md), [`ENVIRONMENT_SETUP.md`](docs/development/ENVIRONMENT_SETUP.md), [`ENVIRONMENT.md`](docs/development/ENVIRONMENT.md) (Ambiente & Ferramentas, LSP/DAP), [`NEXT_STEPS.md`](docs/development/NEXT_STEPS.md) |
| Funcionalidades | [`PROGRESS.md`](docs/features/PROGRESS.md), [`MASTER_PLAN.md`](docs/features/MASTER_PLAN.md), [`KNOWN_ISSUES.md`](docs/features/KNOWN_ISSUES.md)                                                                                                   |
| Integrações     | [`TASK_HUB.md`](docs/integrations/TASK_HUB.md)                                                                                                                                                                                                     |
| Deploy          | [`RELEASES.md`](docs/deployment/RELEASES.md), [`HEROKU.md`](docs/deployment/HEROKU.md)                                                                                                                                                             |
| Segurança       | [`WEB_BACKEND.md`](docs/security/WEB_BACKEND.md), [`SECURITY.md`](SECURITY.md)                                                                                                                                                                     |
| Relatórios      | [`reports/`](reports) (auditorias, QA, staging e OAuth)                                                                                                                                                                                            |

---

## Contribuindo

1. Crie uma branch para a mudança.
2. Respeite os limites entre frontend, comandos Tauri e módulos Rust: operações de sistema ficam no Rust.
3. Atualize a documentação de continuidade (`docs/`) quando mudar a arquitetura ou o estado de uma funcionalidade.
4. Rode o build e os testes relevantes antes de abrir uma contribuição.
5. Não inclua credenciais, tokens, arquivos `.env`, bancos locais ou diretórios do usuário.

Mais em [`CONTRIBUTING.md`](CONTRIBUTING.md).

---

## Licença

Software **proprietário**. O uso é gratuito nas formas autorizadas, mas o código-fonte é privado e **não é open-source**. Nenhum direito de uso, cópia, modificação, distribuição ou engenharia reversa é concedido sem autorização escrita. Consulte [`LICENSE`](LICENSE).

Cactos Mobile/PWA mobile não faz parte deste repositório.
