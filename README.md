<div align="center">

<img src="apps/desktop/public/brand/cactos-wordmark-green.png" alt="Cactos IDE" width="420" />

<h3>A IDE desktop local-first para programar com vários agentes de IA ao mesmo tempo.</h3>

<p>
Canvas espacial, editor, terminais reais, Git e GitHub, SSH remoto e orquestração de<br/>
Codex, Claude Code e Gemini CLI, com o seu código sempre na sua máquina.
</p>

<p>
<a href="https://github.com/yagostn/cactos-ide-releases/releases/tag/v0.2.0-beta.2"><img alt="Versão" src="https://img.shields.io/badge/vers%C3%A3o-0.2.0--beta.2-2fbf7a?style=flat-square" /></a>
<img alt="Status" src="https://img.shields.io/badge/status-beta-orange?style=flat-square" />
<a href="https://github.com/yagostn/CactosIDE/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/yagostn/CactosIDE/ci.yml?branch=main&style=flat-square&label=CI" /></a>
<img alt="Plataformas" src="https://img.shields.io/badge/plataformas-macOS%20%7C%20Windows%20%7C%20Linux-555?style=flat-square" />
<img alt="Licença" src="https://img.shields.io/badge/licen%C3%A7a-propriet%C3%A1ria-red?style=flat-square" />
</p>
<p>
<img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white" />
<img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" />
<img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" />
<img alt="Rust" src="https://img.shields.io/badge/Rust-1.85%2B-000?style=flat-square&logo=rust&logoColor=white" />
<img alt="SQLite" src="https://img.shields.io/badge/SQLite-WAL-003B57?style=flat-square&logo=sqlite&logoColor=white" />
<img alt="Node.js" src="https://img.shields.io/badge/Node.js-24-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white" />
</p>

<p>
<a href="#-funcionalidades"><b>Funcionalidades</b></a> ·
<a href="#-instalação"><b>Instalação</b></a> ·
<a href="#-desenvolvimento"><b>Desenvolvimento</b></a> ·
<a href="#-arquitetura"><b>Arquitetura</b></a> ·
<a href="#-roadmap"><b>Roadmap</b></a> ·
<a href="#-documentação"><b>Documentação</b></a>
</p>

<br/>

<img src="docs/assets/readme/canvas.png" alt="Canvas da Cactos IDE com notas, sessão do Claude Code, terminal, painel Git e navegador" width="100%" />

</div>

<br/>

## 📖 Sumário

- [Sobre](#-sobre)
- [Destaques](#-destaques)
- [Screenshots](#-screenshots)
- [Funcionalidades](#-funcionalidades)
- [Agentes suportados](#-agentes-suportados)
- [Instalação](#-instalação)
- [Desenvolvimento](#-desenvolvimento)
- [Configuração](#-configuração)
- [Arquitetura](#-arquitetura)
- [Stack](#-stack)
- [Estrutura do projeto](#-estrutura-do-projeto)
- [Testes](#-testes)
- [CI e releases](#-ci-e-releases)
- [Segurança e privacidade](#-segurança-e-privacidade)
- [Roadmap](#-roadmap)
- [FAQ](#-faq)
- [Documentação](#-documentação)
- [Contribuindo](#-contribuindo)
- [Licença](#-licença)

----

## 🌵 Sobre

A **Cactos IDE** é um ambiente de desenvolvimento desktop pensado para quem trabalha com agentes de IA de linha de comando. Em vez de alternar entre terminal, editor, navegador e várias janelas de chat, você organiza tudo num **canvas espacial**: sessões de agentes, terminais, notas, tarefas, diffs e páginas web ficam lado a lado, conectados ao mesmo projeto.

A IDE é **local-first**. Ela trabalha direto nos seus diretórios (locais ou em servidores via SSH), guarda o estado num SQLite na sua máquina e executa os CLIs oficiais que você já tem instalados. Código, prompts, conversas e saída de terminal **nunca** vão para os servidores da Cactos.

Os agentes rodam **sob uma política de permissões**: começam somente leitura, cada escrita passa por aprovação ou escopo explícito e nenhum agente recebe flags que desligam o sandbox.

---

## ✨ Destaques

|     |                                                                                                                                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 🧭  | **Canvas espacial** com terminais, agentes, notas, tarefas, Git, navegador e desenhos no mesmo quadro, com layout persistido.      |
| 🤖  | **Vários agentes em paralelo**: Codex, Claude Code e Gemini CLI com sessões, retomada, fila de mensagens e contexto compartilhado. |
| 🧩  | **Orquestração** com supervisor, tarefas com dependências, worktrees isolados e conclusão só com evidência verificada.             |
| 🛡️  | **Permission Engine**: perfis por projeto, aprovações persistidas e trilha de auditoria. Escrita sempre explícita.                 |
| 🖥️  | **Terminais reais** (PTY), Process Manager com logs, portas e health check.                                                        |
| 🌿  | **Git completo**: stage por hunk, branches, worktrees, sync, PRs via `gh` e **checkpoints** que não tocam no seu histórico.        |
| 🔌  | **MCP Hub** para registrar servidores MCP uma vez e entregá-los às sessões sem mexer na configuração global dos agentes.           |
| 🌐  | **Remote SSH**: arquivos, terminais, Git, agentes, LSP e DAP executados no servidor remoto.                                        |
| 📋  | **Task Hub local** com notas, anexos, lista e Kanban persistidos dentro da própria IDE.                                          |
| 🔒  | **Privacidade**: telemetria opt-in, segredos no cofre do sistema e nenhum conteúdo de trabalho enviado para a nuvem.               |

---

## 📸 Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/assets/readme/home.png" alt="Tela inicial" /></td>
    <td width="50%"><img src="docs/assets/readme/chat.png" alt="Chat com o Codex" /></td>
  </tr>
  <tr>
    <td align="center"><b>Tela inicial</b><br/><sub>Abrir pasta, clonar, criar projeto ou conectar via SSH</sub></td>
    <td align="center"><b>Chat com agentes</b><br/><sub>Sessão do Codex com histórico, anexos e voz</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/readme/git.png" alt="Painel Git" /></td>
    <td width="50%"><img src="docs/assets/readme/agentes.png" alt="Configurações de agentes CLI" /></td>
  </tr>
  <tr>
    <td align="center"><b>Git</b><br/><sub>Conflitos, staged/não staged, commit e PR</sub></td>
    <td align="center"><b>Agentes CLI</b><br/><sub>Detecção por host e permissão padrão das conversas</sub></td>
  </tr>
</table>

---

## 🚀 Funcionalidades

<details open>
<summary><b>🧭 Projetos, workspaces e canvas</b></summary>
<br/>

- Projetos a partir de uma pasta local, de um clone (local ou via SSH), de uma pasta nova ou de um diretório num host remoto.
- Vários workspaces e canvases por projeto, com troca sem reiniciar o runtime.
- Canvas com `@xyflow/react`: nós de **terminal**, **agente**, **notas**, **tarefas**, **texto**, **desenho**, **anexo**, **navegador**, **Git**, **checkpoints**, **tarefa externa** e **orquestração**, com conexões, minimap, zoom, modo desenho e comentários.
- Sidebar de projetos e worktrees, abas de workspace, command palette (`⌘K`), painel direito contextual e barra de status com host, branch, agentes e conflitos.
- Onboarding retomável em cinco etapas com aceite de Termos/Privacidade, importação opcional das preferências do VS Code e tour guiado.

</details>

<details>
<summary><b>📝 Editor, arquivos e linguagens</b></summary>
<br/>

- Explorer real e busca por **nome** ou **conteúdo** (ignora `.git`, `node_modules`, `target`, symlinks e arquivos acima de 2 MiB).
- **Monaco Editor** com abas persistidas por workspace e highlighting para JS/TS/JSX, HTML/CSS/JSON/YAML/Markdown, Python, Java, C/C++, C#, Go, Rust, PHP, Ruby, Kotlin, Swift, Dart, SQL, shells, Vue, Svelte, GraphQL e Dockerfile.
- File watcher nativo com proteção contra sobrescrita: se o arquivo mudar fora da IDE enquanto você edita, você escolhe qual versão manter.
- Diff visual contra o `HEAD`.
- **LSP** local e via SSH: diagnósticos, completion, hover, ir para definição e renomear.
- **Debug (DAP)** com `debugpy` e `netcoredbg`: breakpoints, threads, stack, scopes e variáveis.

</details>

<details>
<summary><b>🖥️ Terminais e processos</b></summary>
<br/>

- Terminais reais com `portable-pty` + xterm.js. Eles continuam vivos ao trocar entre Canvas, Chat, Git e SSH.
- Vários terminais independentes por workspace, com histórico e código de saída persistidos.
- **Process Manager** sem shell intermediário: logs em streaming, PID, reinício, encerramento da árvore de processos, detecção de portas e health check TCP.
- Lista de portas em escuta no host com encerramento seguro, que protege processos do sistema, de outros usuários e da própria IDE.

</details>

<details>
<summary><b>🌿 Git, GitHub e checkpoints</b></summary>
<br/>

- Status, diff staged/não staged, **stage por hunk**, commit (com amend), histórico, branches e resolução de conflitos no editor.
- Sincronização explícita: `fetch --all --prune`, `pull --ff-only` e `push`, com indicadores ahead/behind.
- **Worktrees** reais, cada um com sua branch.
- **Checkpoints**: snapshots do diretório de trabalho guardados em `refs/cactos/checkpoints/*`. Não criam commit nem alteram índice ou histórico. Restaurar sempre cria antes um checkpoint de segurança.
- Simulação de conflitos entre branches com `git merge-tree`, sem alterar nada.
- GitHub via CLI oficial `gh`: autenticação, repositórios, pull requests e criação de PR com confirmação.
- Comandos destrutivos como `reset --hard` e `clean` não existem na IDE.

</details>

<details>
<summary><b>🤖 Agentes, permissões e orquestração</b></summary>
<br/>

- Sessões headless de **Codex**, **Claude Code** e **Gemini CLI**, com streaming de eventos, cancelamento e retomada.
- **Permission Engine** com perfis `supervised`, `balanced` e `controlled`:
  - `read-only` é permitido;
  - `workspace-write` exige escopo controlado ou aprovação persistida;
  - `danger-full-access` é sempre rejeitado.
- No Claude Code com escrita, cada `Edit`/`Write` fica suspenso até você aprovar; `Bash` nunca é liberado nesse modo.
- **Message Bus** para enviar mensagens e delegar tarefas entre sessões, e **Context Manager** para contexto compartilhado com proveniência.
- **Orquestração**: um supervisor propõe um plano (que é só rascunho até você validar), as tarefas rodam em paralelo em worktrees isolados e só são concluídas com evidência verificada. Há etapa de revisão e integração.
- **Workflows** locais em grafo, com etapas, papéis, critérios de sucesso, limite de tentativas, pausa e cancelamento.
- Chat com seletor de agente e modelo, anexos de imagem e mensagens de voz.
- Uso e cota dos agentes na barra de status (Codex lido dos arquivos da própria CLI; Claude só com consentimento).

</details>

<details>
<summary><b>🔌 MCP Hub</b></summary>
<br/>

- Registro central de servidores MCP com teste de handshake real (stdio e Streamable HTTP).
- Importa configurações do Claude Code e do Codex com segredos mascarados e sincroniza de volta só com confirmação, backup e restauração.
- Segredos (env e headers) ficam no cofre do sistema operacional.
- Os servidores são entregues **por sessão**: Claude Code recebe `--mcp-config` e Codex recebe overrides `-c mcp_servers.*`, sem alterar a configuração global de nenhum dos dois.

</details>

<details>
<summary><b>📋 Task Hub</b></summary>
<br/>

- Gerenciador de trabalho próprio da IDE, sem depender de Trello, Notion ou outros serviços.
- Visualizações em **Lista** e **Kanban**, com status, prioridade, prazo, notas e busca.
- Anexos de imagens e arquivos copiados para o armazenamento local do aplicativo.
- Dados organizados por projeto e mantidos na máquina junto ao estado da IDE.

</details>

<details>
<summary><b>🌐 Remote SSH</b></summary>
<br/>

- Conexões salvas apenas como metadados, usando sua chave ou ssh-agent. Senhas e chaves privadas não são armazenadas.
- Arquivos, terminais, Git, `gh`, processos, agentes, LSP e DAP executam **no servidor remoto**.
- Verificação estrita de host, timeouts e reconexão explícita do terminal.

</details>

<details>
<summary><b>🧰 Ambiente, navegador, voz e mídia</b></summary>
<br/>

- Detecção de runtimes, SDKs e CLIs (Node, Python, Java, .NET, Go, Rust, PHP, Ruby, Flutter, containers e outros), local ou via SSH.
- Identificação da stack pelos manifestos (React, Next.js, Vue, Angular, Svelte, Astro, NestJS, Tauri, Vite...) com sugestões de comandos que **você** escolhe rodar.
- **Navegador** no canvas com WebView real e perfis de armazenamento isolado, por workspace ou global. Páginas externas não acessam a ponte interna do app.
- Anexos de imagem e áudio, captura de tela e transcrição com motor local. Nada é enviado para fora da máquina.

</details>

<details>
<summary><b>👤 Conta e atualizações</b></summary>
<br/>

- Login com e-mail e senha ou Google/GitHub pelo navegador do sistema.
- Sessão guardada no Keychain, Credential Manager ou Secret Service quando disponível.
- Atualizações pelo updater oficial do Tauri, com assinatura verificada, canais **Alpha**, **Beta** e **Stable** e bloqueio enquanto houver trabalho em andamento (arquivos não salvos, terminais, agentes ou SSH ativos).

</details>

---

## 🤖 Agentes suportados

| Agente                                                  | Detecção | Sessões no Chat/Canvas | Orquestração | Protocolo                               |
| ------------------------------------------------------- | :------: | :--------------------: | :----------: | --------------------------------------- |
| **Codex CLI**                                           |    ✅    |           ✅           |      ✅      | `codex exec --json`                     |
| **Claude Code**                                         |    ✅    |           ✅           |      ✅      | `claude -p --output-format stream-json` |
| **Gemini CLI**                                          |    ✅    |           ✅           |      ✅      | `gemini -p --output-format stream-json` |
| GitHub Copilot CLI, Cursor Agent, Kiro CLI, Antigravity |    ✅    |  Terminal interativo   |      —       | —                                       |
| OpenCode, Grok CLI, Qwen Code, Trae Agent               |    ✅    |  Terminal interativo   |      —       | —                                       |

A Cactos usa os CLIs oficiais que você já tem instalados e autenticados. Ela não faz login por você, não lê tokens de outros aplicativos e não trata "executável encontrado" como "conta autenticada".

---

## 📦 Instalação

> [!IMPORTANT]
> A versão atual é a **v0.2.0-beta.2**. Ela é destinada a testes e pode conter instabilidades. Os pacotes do updater têm assinatura Tauri; os instaladores ainda não possuem Developer ID/notarização da Apple nem Authenticode da Microsoft. Quem já tem a `0.2.0-beta.1` atualiza por dentro do app.

As versões são separadas em três canais:

| Canal      | Versões         | Uso                              |
| ---------- | --------------- | -------------------------------- |
| **Alpha**  | `x.y.z-alpha.N` | Validação inicial                |
| **Beta**   | `x.y.z-beta.N`  | Testes públicos                  |
| **Stable** | `x.y.z`         | Versões estáveis                 |

Cada release terá instaladores para:

| Sistema | Arquitetura                   | Formato           |
| ------- | ----------------------------- | ----------------- |
| macOS   | Apple Silicon (arm64) e Intel | `.dmg`            |
| Windows | x64                           | Setup `.exe`; MSI nas próximas builds |
| Linux   | x64                           | AppImage e `.deb` |

Downloads atuais:

- [macOS Apple Silicon](https://github.com/yagostn/cactos-ide-releases/releases/download/v0.2.0-beta.2/Cactos-IDE_0.2.0-beta.2_macos-arm64.dmg)
- [macOS Intel](https://github.com/yagostn/cactos-ide-releases/releases/download/v0.2.0-beta.2/Cactos-IDE_0.2.0-beta.2_macos-x64.dmg)
- [Windows x64 Setup](https://github.com/yagostn/cactos-ide-releases/releases/download/v0.2.0-beta.2/Cactos-IDE_0.2.0-beta.2_windows-x64.exe)
- [Linux x64 AppImage](https://github.com/yagostn/cactos-ide-releases/releases/download/v0.2.0-beta.2/Cactos-IDE_0.2.0-beta.2_linux-x64.AppImage)

Consulte também as [notas da versão](docs/releases/v0.2.0-beta.2.md), os [checksums](https://github.com/yagostn/cactos-ide-releases/releases/download/v0.2.0-beta.2/SHA256SUMS.txt) e a [página oficial de releases](https://github.com/yagostn/cactos-ide-releases/releases). A landing exige uma conta Cactos antes de iniciar o download.

---

## 💻 Desenvolvimento

### Pré-requisitos

| Ferramenta | Versão                                        |
| ---------- | --------------------------------------------- |
| Node.js    | 24 ou superior                                |
| pnpm       | 10.28 (`corepack enable`)                     |
| Rust       | stable, mínimo 1.85, com `rustfmt` e `clippy` |

<details>
<summary><b>Dependências nativas por sistema</b></summary>
<br/>

**macOS**

```bash
xcode-select --install
```

**Linux (Debian/Ubuntu)**

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev libdbus-1-dev patchelf
```

**Windows**: Microsoft C++ Build Tools e WebView2, conforme os [pré-requisitos do Tauri 2](https://v2.tauri.app/start/prerequisites/).

</details>

Opcionais, detectados automaticamente: `git`, GitHub CLI (`gh`), Codex CLI, Claude Code, Gemini CLI, servidores LSP, `debugpy`/`netcoredbg` e PostgreSQL.

### Início rápido

```bash
# 1. Dependências e arquivos de ambiente
pnpm install
pnpm env:init     # cria os .env que faltam, sem sobrescrever nada
pnpm env:check    # valida a configuração sem imprimir segredos

# 2. API local (terminal 1)
pnpm dev:api:sqlite

# 3. IDE desktop (terminal 2)
pnpm dev:desktop:local
```

Para entrar sem configurar e-mail, crie um admin local em `services/api/.env` e reinicie a API:

```dotenv
CACTOS_BOOTSTRAP_ADMIN_EMAIL=admin@exemplo.local
CACTOS_BOOTSTRAP_ADMIN_PASSWORD=uma-senha-com-8-ou-mais
```

### Modos de execução

| Comando                                         | O que abre                                                              |
| ----------------------------------------------- | ----------------------------------------------------------------------- |
| `pnpm dev:desktop:local`                        | Janela Tauri ligada à API local                                         |
| `pnpm dev:desktop:staging`                      | Janela Tauri ligada à API de staging                                    |
| `pnpm dev:web:local`                            | Landing em `localhost:5173` e console admin em `/admin`                 |
| `pnpm dev:web:staging`                          | Landing/admin ligados ao staging                                        |
| `pnpm dev:api:sqlite` / `dev:api:postgres`      | API com SQLite ou PostgreSQL local                                      |
| `pnpm dev`                                      | Só o frontend no navegador, para trabalho visual (sem comandos nativos) |
| `pnpm --filter @cactos-ide/desktop tauri build` | Bundle nativo local (sem assinatura e sem publicação)                   |

| Serviço        | Porta                     |
| -------------- | ------------------------- |
| Desktop (Vite) | `1420`                    |
| Landing/admin  | `5173` (ou `5174`/`5175`) |
| API            | `8787`                    |

<details>
<summary><b>Todos os scripts da raiz</b></summary>
<br/>

| Script                                             | Descrição                                           |
| -------------------------------------------------- | --------------------------------------------------- |
| `dev`                                              | Frontend desktop no navegador                       |
| `dev:desktop:local` · `dev:desktop:staging`        | Desktop Tauri com API local ou staging              |
| `dev:web:local` · `dev:web:staging`                | Landing/admin com API local ou staging              |
| `dev:api:sqlite` · `dev:api:postgres`              | API com SQLite ou PostgreSQL local                  |
| `env:init` · `env:check` · `env:test`              | Criar, validar e testar a configuração de ambiente  |
| `build`                                            | Build do frontend desktop                           |
| `web:build`                                        | Build da landing/admin                              |
| `test` · `lint`                                    | Testes Vitest e ESLint do desktop                   |
| `api:check` · `api:test`                           | Checagem e testes da API                            |
| `format`                                           | Prettier em todo o repositório                      |
| `release:check`                                    | `api:check` + `api:test`                            |
| `release:version:check`                            | Confere se a versão é a mesma em npm, Cargo e Tauri |
| `release:config:test` · `release:stage:test`       | Testes da configuração e do stage de release        |
| `release:tauri-config`                             | Gera a configuração Tauri de release                |
| `release:metadata` · `release:metadata:merge`      | Checksums e metadados dos artefatos                 |
| `release:manifest:check` · `release:updater:check` | Validação dos manifestos de download e updater      |

</details>

---

## 🔧 Configuração

> [!WARNING]
> Variáveis `VITE_*` são **públicas** e vão dentro do app entregue. Nunca coloque nelas secrets, senhas, chaves ou `DATABASE_URL`. O `pnpm env:check` falha se encontrar algo assim.

| Variável                                                                 | Onde                       | Para quê                                                  |
| ------------------------------------------------------------------------ | -------------------------- | --------------------------------------------------------- |
| `VITE_CACTOS_API_URL`                                                    | `apps/desktop`, `apps/web` | Endereço da API. Obrigatório no desktop e no desenvolvimento web; a landing publicada usa o proxy `/api` da própria origem |
| `VITE_REQUIRE_CACTOS_AUTH`                                               | `apps/desktop`             | Exige login no modo dev. Bundles compilados sempre exigem |
| `CACTOS_API_PORT`                                                        | `services/api`             | Porta da API (padrão `8787`)                              |
| `DATABASE_URL`                                                           | `services/api`             | Usa PostgreSQL no lugar do SQLite (**secreta**)           |
| `CACTOS_BOOTSTRAP_ADMIN_EMAIL` / `_PASSWORD`                             | `services/api`             | Administrador inicial                                     |
| `CACTOS_TASKHUB_TOKEN_KEY`                                               | `services/api`             | Cifra os tokens do Task Hub (**secreta**)                 |
| `CACTOS_{GOOGLE,GITHUB,TRELLO,NOTION,...}_CLIENT_ID/SECRET/REDIRECT_URI` | `services/api`             | OAuth. Sem elas a API responde `oauth_not_configured`     |
| `CACTOS_PUBLIC_RELEASE_REPO`                                             | `services/api`             | Repositório público de binários para downloads e updater  |

Inventário completo, callbacks OAuth, e-mail e solução de problemas: [`docs/development/ENVIRONMENT_SETUP.md`](docs/development/ENVIRONMENT_SETUP.md).

---

## 🧱 Arquitetura

```mermaid
flowchart LR
    subgraph Desktop["apps/desktop · Tauri 2"]
        UI["Frontend React<br/>Zustand · TanStack Query<br/>xyflow · Monaco · xterm.js"]
        RT["Runtime Rust<br/>comandos Tauri · SQLx<br/>PTY · Git · agentes · SSH"]
        UI -- "invoke tipado<br/>validado com Zod" --> RT
    end

    RT --> DB[("SQLite local<br/>WAL")]
    RT --> FS["Projeto<br/>local ou ssh://"]
    RT --> CLI["CLIs de agentes<br/>Codex · Claude · Gemini"]
    RT --> GIT["git · gh"]

    subgraph Nuvem["Serviços Cactos"]
        WEB["apps/web<br/>landing + /admin"]
        API["services/api<br/>Node.js"]
        API --> APIDB[("SQLite ou<br/>PostgreSQL")]
        WEB --> API
    end

    UI -- "conta · Task Hub<br/>(sem código nem prompts)" --> API
    API --> OAUTH["Google · GitHub · Trello<br/>Notion · Linear · Jira"]
```

**Princípios de projeto**

- 🔐 **O frontend não executa nada no sistema.** Arquivos, processos, banco e credenciais passam por comandos Rust ([ADR-002](docs/architecture/DECISIONS.md)).
- 📁 **Caminhos validados no backend**: tudo é canonicalizado e recusado se sair da raiz do projeto.
- 🚫 **Sem shell**: Git, `gh`, processos e agentes rodam com argumentos estruturados e timeout, nunca via `sh -c`.
- 📐 **Contratos verificados**: respostas do runtime passam por schemas Zod antes de entrar na UI.
- 🧾 **Estado honesto**: o que estava rodando quando a IDE fechou aparece como `interrupted`, sem fingir restauração.
- 🧩 **Workspace ≠ Workflow ≠ Session**: ambiente visual, plano executável e execução viva são entidades separadas.

Mais detalhes em [`docs/architecture/ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md).

---

## 🧪 Stack

| Camada                | Tecnologias                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Desktop · UI**      | React 19, TypeScript 5.9, Vite 7, Tailwind CSS 4, Zustand, TanStack Query, React Flow, Monaco, xterm.js, Radix |
| **Desktop · runtime** | Rust, Tauri 2, Tokio, SQLx + SQLite, portable-pty, notify, keyring                                             |
| **Landing · admin**   | React 19, Vite 7, Tailwind CSS 4, Framer Motion, GSAP                                                          |
| **API**               | Node.js 24 (`node:http`), SQLite ou PostgreSQL                                                                 |
| **Qualidade**         | Vitest, Testing Library, ESLint, Prettier, `node --test`, PGlite, `cargo test`, Clippy                         |
| **CI/CD**             | GitHub Actions, bundles Tauri por plataforma, updater assinado                                                 |

---

## 📁 Estrutura do projeto

```text
cactos-ide/
├── apps/
│   ├── desktop/                 # 🖥️ A IDE
│   │   ├── src/                 #    Frontend React
│   │   │   ├── components/      #    canvas, chat, terminal, git, settings, orchestrator...
│   │   │   ├── lib/             #    clientes do runtime e lógica testável
│   │   │   ├── startup/         #    splash, onboarding e tela inicial
│   │   │   └── stores/          #    estado global (Zustand)
│   │   └── src-tauri/           #    Runtime Rust
│   │       ├── src/             #    comandos, agentes, orquestração, MCP, checkpoints, mídia
│   │       ├── migrations/      #    migrations do SQLite local
│   │       └── tauri.conf.json
│   └── web/                     # 🌐 Landing page e console administrativo
├── services/
│   └── api/                     # ☁️ API de identidade, downloads, admin e Task Hub
├── packages/
│   └── shared-types/            # 📐 Tipos e schemas Zod compartilhados
├── scripts/                     # 🔧 Ambiente, dev e release
├── docs/                        # 📚 Documentação técnica
├── reports/                     # 🧾 Auditorias e evidências de QA
└── .github/workflows/           # ⚙️ CI e release
```

---

## ✅ Testes

```bash
pnpm test && pnpm lint          # desktop: Vitest + ESLint
pnpm web:build                  # landing/admin
pnpm api:check && pnpm api:test # API: SQLite e PostgreSQL (PGlite)
pnpm env:test                   # scripts de ambiente
pnpm release:config:test        # configuração de release
pnpm release:stage:test         # stage de GitHub Releases
```

Runtime Rust (rode `pnpm build` antes, porque o Tauri embute os assets):

```bash
cd apps/desktop/src-tauri
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test
```

> [!TIP]
> A suíte Vitest do desktop usa jsdom e consome bastante memória. No dia a dia, rode só os arquivos ligados à sua mudança: `pnpm --filter @cactos-ide/desktop exec vitest run <arquivo>`.

---

## 🔄 CI e releases

**CI** (`.github/workflows/ci.yml`), em todo push para `main` e em pull requests:

| Job             | O que valida                                                        |
| --------------- | ------------------------------------------------------------------- |
| `frontend`      | Lint, testes e build do desktop                                     |
| `web-api`       | Build da landing, checagem e testes da API, testes de release       |
| `rust`          | `fmt`, `check`, `test` e `clippy` do runtime                        |
| `tauri-bundles` | Testes Rust e bundles de QA para macOS (arm64/x64), Windows e Linux |

**Release** (`.github/workflows/release.yml`) é um workflow **manual** que recebe a tag SemVer exata, confere a versão em todos os manifestos, compila e assina nos quatro runners e monta um pacote `release-stage` com instaladores, pacotes do updater, `latest.json` e checksums. Ele **não publica nada**: a publicação no repositório de binários é um passo separado e exige aprovação do mantenedor.

Guia completo: [`docs/release/GITHUB_RELEASES_SETUP.md`](docs/release/GITHUB_RELEASES_SETUP.md).

---

## 🔒 Segurança e privacidade

| O que                  | Como                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------ |
| **Seu código**         | Fica na sua máquina. A API nunca recebe código, prompts, chats, comandos, saída de terminal ou chaves. |
| **Telemetria**         | Desligada por padrão. Só eventos agregados e de uma lista fechada, após consentimento.                 |
| **Segredos**           | Cofre do sistema operacional no desktop; tokens de provedores cifrados (AES-256-GCM) na API.           |
| **Agentes**            | Nunca recebem flags de bypass. Escritas passam pelo Permission Engine e ficam auditadas.               |
| **Ações sensíveis**    | Push, pull, troca de branch, PR, restauração e sync externo só por ação explícita.                     |
| **Conta**              | `scrypt`, cookies `HttpOnly`, verificação de e-mail, OAuth com PKCE, rate limit e MFA para admins.     |
| **Navegador embutido** | Páginas externas não acessam a ponte interna do app.                                                   |

Encontrou uma vulnerabilidade? Siga a [política de segurança](SECURITY.md) e reporte em privado.

---

## 📍 Roadmap

**Pronto no código**

- [x] Shell Tauri 2, persistência SQLite e restauração de workspaces
- [x] Canvas espacial com nós, conexões e layout persistido
- [x] Explorer, Monaco, busca, diff e proteção contra sobrescrita
- [x] Terminais PTY e Process Manager
- [x] Git, worktrees, checkpoints e GitHub via `gh`
- [x] Adaptadores Codex, Claude Code e Gemini CLI
- [x] Permission Engine, Message Bus e Context Manager
- [x] Orquestração com supervisor, worktrees e critérios por evidência
- [x] MCP Hub, Task Hub e Remote SSH
- [x] LSP e DAP (local e SSH)
- [x] Conta Cactos, landing, console admin e MFA
- [x] Pipeline de release com canais Alpha/Beta/Stable

**Falta validar ou publicar**

- [x] Primeira Beta pública com assinaturas do updater Tauri
- [ ] MSI e DEB publicados em uma próxima build validada
- [ ] Assinatura e notarização macOS e Authenticode Windows em execução real
- [ ] Atualização ponta a ponta em macOS, Windows e Linux
- [ ] OAuth com clientes reais (Google, GitHub, Trello, Notion, Linear, Jira)
- [ ] LSP/DAP com servidores reais instalados; transporte para Delve e CodeLLDB
- [ ] Adaptadores para mais agentes além dos três atuais
- [ ] Restauração de processos após reiniciar a IDE

Acompanhe em [`PROGRESS.md`](docs/features/PROGRESS.md), [`KNOWN_ISSUES.md`](docs/features/KNOWN_ISSUES.md) e [`NEXT_STEPS.md`](docs/development/NEXT_STEPS.md).

---

## ❓ FAQ

<details>
<summary><b>A Cactos IDE é open-source?</b></summary>
<br/>
Não. O app é gratuito para os usos autorizados, mas o código é proprietário. Veja a <a href="#-licença">licença</a>.
</details>

<details>
<summary><b>Meu código vai para a nuvem?</b></summary>
<br/>
Não. Arquivos, prompts, conversas e saída de terminal ficam na sua máquina (ou no seu servidor SSH). Os agentes conversam diretamente com seus próprios fornecedores, usando as CLIs e as contas que você já configurou.
</details>

<details>
<summary><b>Preciso pagar pelos agentes?</b></summary>
<br/>
A Cactos não vende acesso a modelos. Ela usa os CLIs que você já tem, então custos e limites são os da sua conta em cada fornecedor.
</details>

<details>
<summary><b>Por que preciso de uma conta Cactos?</b></summary>
<br/>
A conta controla o acesso aos downloads e às integrações OAuth do Task Hub. Ela é separada do GitHub e dos agentes, e não recebe nada do seu trabalho.
</details>

<details>
<summary><b>Os agentes podem apagar meus arquivos?</b></summary>
<br/>
Por padrão as sessões são somente leitura. A escrita depende de um escopo que você liberou ou de uma aprovação explícita, e é registrada em auditoria. O acesso total sem sandbox é bloqueado. Para desfazer mudanças, use os checkpoints.
</details>

---

## 📚 Documentação

| Área                | Documentos                                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Arquitetura**     | [Arquitetura](docs/architecture/ARCHITECTURE.md) · [Decisões (ADRs)](docs/architecture/DECISIONS.md) · [Estrutura do monorepo](docs/architecture/MONOREPO_STRUCTURE.md)                                 |
| **Desenvolvimento** | [Setup](docs/development/SETUP.md) · [Ambientes](docs/development/ENVIRONMENT_SETUP.md) · [Ambiente & Ferramentas](docs/development/ENVIRONMENT.md) · [Próximos passos](docs/development/NEXT_STEPS.md) |
| **Produto**         | [Progresso](docs/features/PROGRESS.md) · [Plano mestre](docs/features/MASTER_PLAN.md) · [Problemas conhecidos](docs/features/KNOWN_ISSUES.md) · [Changelog](CHANGELOG.md)                               |
| **Integrações**     | [Task Hub](docs/integrations/TASK_HUB.md)                                                                                                                                                               |
| **Deploy**          | [GitHub Releases](docs/release/GITHUB_RELEASES_SETUP.md) · [Releases e assinatura](docs/deployment/RELEASES.md) · [Heroku (staging)](docs/deployment/HEROKU.md)                                         |
| **Segurança**       | [Backend web](docs/security/WEB_BACKEND.md) · [Política de segurança](SECURITY.md)                                                                                                                      |
| **Auditorias**      | [Auditoria de escopo](reports/audits/AUDIT_2026-10-24.md) · [Resultados de testes](reports/audits/TEST_RESULTS.md) · [Relatórios](reports)                                                              |

---

## 🤝 Contribuindo

Contribuições são feitas por membros autorizados do time.

1. Crie uma branch curta a partir de `main`.
2. Mantenha os limites entre frontend, comandos Tauri e módulos Rust: operações de sistema ficam no Rust.
3. Atualize a documentação em `docs/` quando mudar arquitetura ou o estado de uma funcionalidade.
4. Rode o build e os testes relacionados à mudança.
5. Abra o pull request para `main`.
6. Nunca inclua credenciais, tokens, `.env`, bancos locais ou dados de usuários.

Detalhes em [`CONTRIBUTING.md`](CONTRIBUTING.md).

---

## 📄 Licença

Copyright © 2026 Cactos IDE. **Todos os direitos reservados.**

Software proprietário e confidencial. O uso é gratuito nas formas autorizadas, mas o código-fonte **não é open-source** e nenhum direito de cópia, modificação, distribuição ou engenharia reversa é concedido sem autorização escrita. Veja [`LICENSE`](LICENSE).

<br/>

<div align="center">
  <img src="apps/desktop/public/brand/cactos-mark-green.png" alt="Cactos" width="48" />
  <br/>
  <sub>Feito com 🌵 pelo time Cactos</sub>
</div>
