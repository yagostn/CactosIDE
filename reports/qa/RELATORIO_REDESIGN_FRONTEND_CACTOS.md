# Relatório — Redesign modular do front-end desktop (etapa inicial)

Data: 26/10/2026 · Escopo: `apps/desktop` (shell, titlebar, sidebar, projetos/worktrees, abas centrais, terminal, configurações). `apps/web`, `apps/admin`, `services/api`, updater, MFA e assinatura **não foram tocados**. Nenhum commit, push, deploy ou acesso remoto foi feito.

As imagens da Orca foram usadas só como referência visual e de interação (densidade, segmentação, menus, modais). Nenhum código, nome, logo ou texto da Orca foi copiado; a identidade é a da Cactos (marca original sem alteração de geometria, verde `#10ad78`, pretos e cinzas neutros).

## 1. Resultado em uma tabela

| Fase | Estado | Observação |
|---|---|---|
| A. Titlebar e moldura nativa | **Implementada; macOS validado em janela real** | Windows/Linux **NÃO VALIDADO** (só por construção) |
| B. Sidebar | Implementada e validada (jsdom + navegador + janela real) | Itens sem fonte de dados aparecem desativados, não decorativos |
| C. Adicionar projeto / Criar worktree | Implementada; fluxos cobertos por testes com backend simulado | Execução real via UI **NÃO VALIDADA** |
| D. Abas centrais | Implementada e validada em testes e navegador | Canvas: ver decisão em 3.4 |
| E. Terminal | Implementado; PTY real **não exercitado pela UI** | Tema/contraste validados |
| F. Configurações em tela cheia | Implementada e validada | 17 categorias, busca, host por categoria |
| G. Arquitetura e qualidade | Implementada | Ver mapa de componentes |

## 2. Verificações executadas

| Verificação | Resultado |
|---|---|
| `tsc -b` | passou |
| `eslint . --max-warnings 0` | passou |
| `vitest run` | **30 arquivos, 128 testes passaram** (antes: 20 arquivos, 52 testes) |
| `NODE_ENV=production vite build` | passou (aviso não fatal de chunk grande, já existente) |
| `cargo test` | **72 testes passaram** (+1 novo) |
| `cargo clippy --all-targets -- -D warnings` | passou |
| `cargo fmt --check` | passou |
| `git diff --check` | passou |
| `pnpm tauri dev` com identificador QA `dev.cactoside.qa.redesign` | janela abriu; banco isolado, removido ao final |

Validação visual:

- **Janela Tauri real (macOS)**, banco QA descartável + repositório Git temporário com worktree real e `origin` GitHub: `assets/redesign-frontend/01-janela-nativa-macos.png` e `02-janela-nativa-banco-vazio.png`. Confirmado: controles nativos do sistema intactos, logo + “Cactos IDE” ao lado, botão de sidebar, **sem setas voltar/avançar**, três segmentos alinhados, worktrees reais (`main` primária e `feat/sidebar-redesign`), agentes CLI reais detectados, avatar do owner GitHub carregando sob a CSP, estados vazios honestos.
- **Navegador (Brave headless + CDP)** com um harness que simula somente o IPC do Tauri (fixtures de QA, **não fazem parte do produto**): demais imagens em `assets/redesign-frontend/`. Usado para modais, menus, abas, terminal, temas, tema claro, busca nas configurações e janela mínima (1000×680) com painéis recolhidos. As telas “fixtures” mostram dados de teste, não dados reais.

## 3. O que mudou

### 3.1 Moldura e titlebar (Fase A)

- `tauri.conf.json`: `titleBarStyle: "Overlay"`, `hiddenTitle`, `trafficLightPosition {16,16}` (chaves confirmadas no schema do Tauri CLI 2.x; só afetam macOS, Windows/Linux seguem com decorações nativas).
- `capabilities/default.json`: `core:window:allow-start-dragging` e `allow-toggle-maximize` (necessárias para `data-tauri-drag-region` e duplo clique).
- CSP: `img-src` passou a permitir `https://avatars.githubusercontent.com` (apenas avatares públicos de owners GitHub).
- `layout/AppShell`: três colunas, cada uma com seu `TitlebarSegment` (sidebar, centro, direita), separadores e fundos distintos alinhados aos redimensionadores. O header monolítico e a segunda faixa redundante deixaram de existir.
- Área segura dos traffic lights só no macOS (`isMac`), nunca desenhados à mão. Com a sidebar recolhida, o cluster (logo + nome + toggle) passa para o início do segmento central.
- `ResizeHandle` com ponteiro **e teclado** (setas, Home/End, duplo clique restaura), larguras mínimas e persistência em `layout-store`.

### 3.2 Sidebar e projetos (Fases B e C)

- Busca (⌘K/Ctrl+K), navegação Início/Canvas/Terminal/Chat/Tarefas com estado selecionado e botão **+** contextual em Canvas, Terminal e Chat (cria instância nova; clicar na linha apenas reabre a existente).
- Projetos com contagem real, avatar do owner (GitHub), `owner/repo`, worktrees **reais** (`git worktree list`), cartões com branch, “primária”, host (Local/SSH), agente ativo (nome vindo do `agentId` real) e duração. Nome longo truncado com tooltip. Não se infere modelo de IA.
- Menu de opções do workspace persistido: host, projetos, agrupar (Nenhum/Status/Projeto), ordenar, ordem do projeto, layout compacto/detalhado, propriedades visíveis, ocultar branch padrão e HEAD desanexado. **PR, suspensos, criados por automação/CLI e outros clientes aparecem desativados com “Indisponível”** porque a Cactos não tem essa fonte de dados.
- Rodapé: seletor de host preservando a lógica anterior, conta (avatar/iniciais + nome), configurações, ajuda. O menu de ajuda tem só ações/links reais (atalhos, feedback, documentação, changelog, GitHub, verificar atualizações, reiniciar com confirmação se houver trabalho não salvo).
- **Adicionar projeto**: host, “Navegar pela pasta” (diálogo nativo no local; caminho absoluto validado pelo backend no SSH), clonar de URL e criar novo projeto. Validação de URL (rejeita `--opções`), nome e caminho; erros do backend aparecem sem fechar o diálogo; cancelar não altera nada.
- **Criar worktree**: projeto, destino, branch base, modos Inteligente/GitHub/Branch/Nome, agente opcional, avançado (pasta, abrir terminal), “Criar mais”, ⌘/Ctrl+Enter. Impede branch já aberta em outro worktree, caminho duplicado, base inexistente; avisa sobre alterações não commitadas.

### 3.3 Backend (mudanças pequenas e compatíveis)

| Comando | Motivo |
|---|---|
| `add_existing_project` (novo) | **Lacuna real:** `create_project` rejeita caminhos existentes, então não havia como registrar uma pasta já existente. Valida diretório, recusa a raiz do sistema e devolve o projeto existente em vez de duplicar. |
| `git_remote_url` (novo) | Owner/repo para o avatar; devolve `None` sem origin/Git. |
| `git_create_worktree` + `base_ref` opcional | Branch base. Validação extraída para `resolve_worktree_base` e testada (nome seguro + commit existente). |

### 3.4 Abas centrais (Fase D)

- `stores/workspace-tabs-store`: abas independentes por projeto (home, canvas, terminal, chat, arquivo), fechar, reordenar (arrastar), indicador de alteração/sessão viva, persistência segura (arquivos e estado de sessão viva **não** são persistidos; arquivos voltam pelo estado do editor).
- **Decisão — Canvas:** “Canvas +” cria um **workspace real** (`Canvas N`) no banco e abre sua aba; todas as abas de Canvas compartilham uma única instância do ReactFlow (a lógica de orquestração, nodes, conexões e aprovações não foi alterada). Fechar a aba não apaga o canvas.
- Terminal e Chat criam instâncias independentes; chat/terminal de worktree herdam o `cwd` do worktree. Fechar terminal ativo pede confirmação (preferência) e encerra o PTY daquela aba somente.
- Atalhos centralizados (`lib/shortcuts`), padrão macOS/Windows-Linux, e a mesma tabela alimenta a tela de atalhos (os ⌘1/⌘2/⌘3 que existiam na tela antiga eram fictícios e foram removidos).

### 3.5 Terminal (Fase E)

- `terminal/TerminalView` (PTY real, mesma lógica de sessão/replay/resize), `TerminalToolbar` mínima, `TerminalTab`. Removidos “Terminal 1”, numerações e botões duplicados; título da aba = `shell · pasta`.
- Temas preto, cinza, branco e **personalizado** (fundo, texto, cursor, seleção), paleta ANSI adaptada ao fundo, fonte, tamanho, altura de linha, cursor piscante e scrollback, com pré-visualização e **contraste WCAG ≥ 4,5:1** (tema ilegível cai para o preto). Aplica ao vivo sem recriar o terminal e sem afetar editor/Canvas.
- Copiar/colar no padrão do SO (⌘C/⌘V; Ctrl+Shift+C/V; Ctrl+C continua enviando SIGINT).

### 3.6 Configurações (Fase F)

Página em tela cheia dentro da janela principal (carregada sob demanda, sem segunda janela nativa; o workspace permanece montado, então buffers do Monaco e terminais não se perdem). Sidebar de categorias, **Voltar ao app**, busca (⌘/Ctrl+F) por título e palavras-chave com salto até a configuração, escopo global/por host rotulado, seletor de host nas categorias por host, indicador “salvo”. Preferências antigas continuam compatíveis (mesma chave, novos campos com padrão).

### 3.7 Mapa componente atual → novo

| Antes | Depois |
|---|---|
| `App.tsx` (header + footer + 5 modais inline, 1759 linhas) | `App.tsx` orquestra (~1,6 mil linhas; ainda contém a paleta de comandos e o diálogo “Executar processo”, agora sobre `shared/Modal`) + `layout/AppShell`, `projects/AddProjectDialog`, `projects/CreateWorktreeDialog`, `shared/Modal`, `shared/ConfirmDialog` |
| `Sidebar.tsx` | `layout/Sidebar`, `projects/ProjectTree`, `projects/ProjectCard`, `projects/WorkspaceOptionsMenu`, `projects/OwnerAvatar`, `layout/HostSelector`, `layout/HelpMenu`, `layout/AccountBadge` |
| `CenterWorkspace.tsx` (3 modos fixos) | `layout/CenterWorkspace` (slots montados) + `layout/WorkspaceTabBar` + `stores/workspace-tabs-store` |
| `ConsoleWorkspace.tsx` + `TerminalPane.tsx` | `terminal/TerminalView`, `TerminalToolbar`, `TerminalTab` |
| `SettingsDialog.tsx` (modal) | `settings/SettingsPage`, `SettingsSidebar`, `SettingsSearch`, `KeyboardShortcuts`, `TerminalThemeSettings`, `SettingsCategories`, `catalog`, `preferences`, `SettingsSections` (seções antigas reaproveitadas) |
| CSS espalhado | `styles/tokens.css` (tokens) + `styles/shell.css`; ~984 linhas de CSS legado sem uso removidas de `preferences.css` |
| — | `shared/IconButton`, `Tooltip`, `Menu` (portal, setas, Esc, limitado à janela), `EmptyState` |

## 4. Não validado, bloqueado ou limitado (sem simulações)

**NÃO VALIDADO (nunca aprovado):**
- Titlebar e controles em **Windows e Linux** (mantêm decorações nativas por configuração; não testado nesses SOs).
- Arrastar a janela, duplo clique para maximizar e tela cheia no macOS (permissões concedidas, mas sem automação para exercitar).
- Pela UI real: abrir pasta pelo diálogo nativo, clonar, criar worktree, `pwd` no novo terminal-aba, múltiplas abas de terminal simultâneas, confirmação ao fechar, restauração de abas após reiniciar. Esses fluxos têm testes de componente com backend simulado, e a base de worktree tem teste Rust com Git real, mas **não foram executados de ponta a ponta na janela**.
- Fluxos SSH (host, clone, terminal), PRs do GitHub, avatar de organização (só o de usuário foi visto), Task Hub.

**Bloqueado por falta de infraestrutura no backend:**
- Foto da conta: a API Cactos não devolve imagem do usuário; a UI aceita `avatarUrl` https opcional e hoje mostra iniciais.
- Worktree e “criar projeto vazio” em host SSH; não existe navegador de diretórios remoto (campo de caminho absoluto, validado com `test -d`).
- Escolha de shell padrão; edição de atalhos (sem infraestrutura nem detecção de conflitos).
- Agrupar por PR e filtros de suspensos/automação/CLI/outros clientes; modelo do agente (não é registrado).
- Sugestão inteligente por IA: o modo Inteligente é uma resolução local (branch existente, `#N`/URL de PR do GitHub, nome); GitLab/Jira não são suportados.

**Limitações e decisões a revisar:**
- Links do menu de ajuda apontam para o repositório `github.com/yagostn/CactosIDE` (origin do Git). Centralizados em `lib/app-links.ts`; troque quando houver site/docs próprios.
- Ao trocar de projeto, os xterm das abas do outro projeto são desmontados (o PTY continua vivo e reanexa com replay do buffer do backend); o scrollback local do xterm não é preservado.
- Arquivos abertos agora pertencem ao **projeto**, não a cada workspace/canvas.
- PRs vindos de forks não são suportados no modo GitHub (apenas branches presentes em `origin`).
- Em desenvolvimento (StrictMode), o xterm registra `Cannot read properties of undefined (reading 'dimensions')` no mount/unmount duplo; já existia no padrão anterior e não afeta o build de produção.
- Mensagens de erro de schema (zod) ainda aparecem cruas em alguns painéis legados (`AgentsPanel`).

## 5. Incidentes durante a execução (transparência)

1. **Sessão do Codex editando o mesmo diretório em paralelo.** Detectei o processo e arquivos que não escrevi (`terminal/TerminalWorkspace.tsx`, `lib/worktree-naming.test.ts`, alterações em `RightPanel.tsx`/`App.tsx`). Parei e perguntei; a orientação foi que a sessão seria pausada. Reconciliei `RightPanel`/`App` e mantive o teste `worktree-naming.test.ts` do outro agente (passa). **`terminal/TerminalWorkspace.tsx` está órfão (ninguém importa) e foi deixado para você decidir.**
2. **Remoção de arquivos com alterações não commitadas.** `ConsoleWorkspace.tsx`/teste, `Sidebar.tsx`/teste e `CenterWorkspace.tsx`/teste foram substituídos pelos novos componentes. Antes de apagar `Sidebar` e `CenterWorkspace` fiz cópia integral; do `ConsoleWorkspace.tsx` apaguei **antes** de copiar e só consegui reconstruir parte da lógica (sem o JSX). Preservados como `.txt` em `reports/qa/legacy-backup-redesign/` (inclui `App.tsx` e `preferences.css` de antes do redesign). A versão commitada de cada arquivo continua no Git; só o diff local não commitado de `ConsoleWorkspace.tsx` e do seu teste não é totalmente recuperável.
3. Os dados de QA (banco `dev.cactoside.qa.redesign`, WebKit/Caches) foram criados e **removidos**; o repositório Git de fixture ficou apenas no diretório temporário da sessão.

## 6. Arquivos

**Novos:** `src/styles/{tokens,shell}.css`; `src/lib/{platform,safe-storage,shortcuts,agent-meta,app-links,git-remote,workspace-options,project-validation,terminal-theme,worktree-naming}.ts` (+ testes); `src/stores/{layout-store,workspace-tabs-store}.ts` (+ teste); `src/components/layout/*`, `projects/*`, `shared/*`, `terminal/{TerminalView,TerminalToolbar,TerminalTab}.tsx`, `canvas/CanvasToolbar.tsx`, `settings/*` (+ testes de Sidebar, CenterWorkspace, WorkspaceTabBar, SettingsPage, AddProjectDialog, CreateWorktreeDialog); `assets/redesign-frontend/*.png`; `legacy-backup-redesign/*`.

**Modificados:** `App.tsx`, `main.tsx`, `RightPanel.tsx`, `preferences.css` (limpeza), `lib/runtime.ts` (`gitRemoteUrl`, `addExistingProject`, `baseRef`), `lib/preferences-storage.ts`, `lib/auth-client.ts` (`avatarUrl` opcional), `src-tauri/src/lib.rs`, `tauri.conf.json`, `capabilities/default.json`.

**Removidos (substituídos):** `components/{Sidebar,CenterWorkspace,ConsoleWorkspace,TerminalPane,SettingsDialog}.tsx` e testes correspondentes (movidos/reescritos).

## 7. Próximos passos sugeridos

1. Você exercitar na janela real: abrir pasta, clonar, criar worktree, terminais em abas, fechar com confirmação, reiniciar e conferir restauração de abas, arrastar a janela e tela cheia no macOS.
2. Validar Windows e Linux (titlebar, atalhos Ctrl, copiar/colar do terminal).
3. Decidir sobre `TerminalWorkspace.tsx` (órfão) e confirmar os links do menu de ajuda.
4. Backend: foto da conta, navegador de diretórios remoto, worktrees em SSH, origem de criação do worktree (para os filtros hoje desativados).
5. Etapa seguinte do redesign (Canvas/Chat/Editor internos): o shell já está pronto para recebê-los; nada da lógica interna foi refatorado.

---

# Reconciliação e estabilização do redesign (26/10/2026)

Escopo: apenas preservar funcionalidades e estabilizar; **nenhum redesign visual novo**. Backups preservados e intocados em `legacy-backup-redesign/` e `legacy-backup-etapa2/`. Sem commit/push/deploy, sem `reset`/`clean`.

## Método
`git status` (156 entradas, incluindo trabalho de outros agentes), leitura dos backups (`App`, `Sidebar`, `CenterWorkspace`, `ConsoleWorkspace.parcial`, `RightPanel`…), comparação de identificadores do `App.tsx` antigo × atual (todos os "FALTA" têm substituto: `activeCenterTab`→store de abas, `closeEditorFile`→`requestCloseTab`, `dirtyFiles`→`tab.dirty`, `sidebarCollapsed`→layout-store, `settingsOpen`→`view`, modais de projeto→`AddProjectDialog`, `selectMode`→abas), detecção de módulos sem importadores e execução de fluxos no navegador de QA.

## Matriz de regressão
| Funcionalidade | Antes | Agora | Status | Evidência | Ação |
|---|---|---|---|---|---|
| Canvas (nodes, conexões, templates, drag de tarefa externa, persistência) | `App` com ReactFlow e `viewMode` | mesma lógica, aba "Canvas" compartilhando uma instância | PRESERVADA COM ALTERAÇÕES | handlers idênticos no diff de identificadores; testes de abas | — |
| Canvas: nome ao criar workspace | modal com nome | "+" cria `Canvas N` direto (pedido da Etapa 1); backend não tem rename | PRESERVADA COM ALTERAÇÕES | sem `rename_workspace` no Rust | pendência: comando de rename |
| Terminal: PTY, resize, replay, SSH | `TerminalPane` | `TerminalView` (mesma lógica + cópia/cola por SO) | PRESERVADA | testes + QA | — |
| Terminal: grade 1/2/3 colunas | `ConsoleWorkspace` | removida (abas independentes) | PRESERVADA COM ALTERAÇÕES (remoção deliberada do "excesso de chrome") | backup + `TerminalWorkspace.codex.tsx.txt` | decisão de produto se quiser dividir painéis |
| Terminal: restaurar sessões vivas ao abrir projeto | `listTerminals` no `ConsoleWorkspace` | **REGRESSÃO** (abas só reanexavam as persistidas) | **RECUPERADA** | `use-restore-terminals.ts` + 2 testes | — |
| Terminal SSH | terminal no painel direito | aba de terminal SSH (seletor de host) | PRESERVADA | `openSshTerminal`; testes Sidebar | — |
| Chat (intent, agentes, histórico) | `ChatWorkspace` único | instâncias por aba, mesmos props | PRESERVADA COM ALTERAÇÕES | evento `open-agent-chat` preservado | — |
| Editor (Monaco, dirty, diff, reveal, salvar) | abas de arquivo no `CenterWorkspace` | abas no store; confirmação via diálogo (era `window.confirm`) | PRESERVADA COM ALTERAÇÕES (estado por projeto, não por workspace) | testes de abas | — |
| Sidebar: projetos, workspaces, expandir/recolher | `Sidebar` | `ProjectTree` + cartões de worktrees | PRESERVADA COM ALTERAÇÕES | 11 testes | — |
| Sidebar: "Iniciar agente" | botão no workspace ativo | **REGRESSÃO** | **RECUPERADA** (menu do cartão → sala de agentes) | teste Sidebar | — |
| Sidebar: menu de contexto do projeto (abrir/novo workspace/copiar caminho) | clique direito e "···" | só "···" | PRESERVADA COM ALTERAÇÕES | testes | — |
| Sidebar: trilho recolhido | ícones | oculta inteira (cluster fica na titlebar) | PRESERVADA COM ALTERAÇÕES | QA 1000×680 | — |
| Projetos: criar, clonar (local/SSH), abrir existente | 2 modais | `AddProjectDialog` (+ comando novo para pasta existente) | PRESERVADA COM ALTERAÇÕES | 6 testes | — |
| Worktrees | form no `GitPanel` | `CreateWorktreeDialog` | PRESERVADA COM ALTERAÇÕES | 6 testes + Rust | — |
| Git (status, stage, commit, branches, PR, histórico) | `GitPanel` | novo painel (mais capacidades) | PRESERVADA COM ALTERAÇÕES (lista de repositórios GitHub removida) | 17 testes | pendência: listar repositórios GitHub |
| SSH: gerenciar conexões e abrir terminal/projeto remoto | `SshPanel` no painel direito com callbacks | `SshPanel` em Configurações **sem callbacks** | **REGRESSÃO** | `disabled={!onOpenTerminal}`; projeto remoto criado não entrava na lista | **RECUPERADA** (callbacks via `SettingsPage`) + teste |
| Task Hub | painel direito | aba central "Tarefas" | PRESERVADA COM ALTERAÇÕES | `openTool('tasks')`, sidebar | — |
| Agentes CLI (sala de agentes) | painel direito | aba central + atalho em Configurações | PRESERVADA COM ALTERAÇÕES | teste de regressão | — |
| Navegador integrado, Notas/contexto compartilhado, Logs de agentes | painel direito | **REGRESSÃO**: componentes órfãos | **RECUPERADA** (abas centrais, menu de comandos, duplo clique em nós) | `regression-tools.test.tsx` | — |
| Workflows, Depuração | painel direito | abas centrais | PRESERVADA COM ALTERAÇÕES | Etapa 2 | — |
| Configurações (aparência, editor, terminal, canvas, dados, ambiente, integrações, atualizações) | modal | página cheia, mesmas seções | PRESERVADA COM ALTERAÇÕES | 7 testes | — |
| Persistência de layout/abas/preferências | localStorage | idem + stores | PRESERVADA | QA navegador: reload mantém abas por projeto | — |
| Navegação e isolamento entre projetos | modos globais | abas por projeto | PRESERVADA COM ALTERAÇÕES | QA: P2 não mostra abas de P1; fechar aba não afeta outras | — |
| Atalhos (⌘K/P/B/W/Tab) | handler no `App` | registro central (+ novos) | PRESERVADA | `shortcuts.test.ts` | — |
| Modais (paleta, executar processo) | overlays sem Esc/foco | Radix (foco preso, Esc) | PRESERVADA COM ALTERAÇÕES | testes | — |
| Gerenciamento de arquivos | só criar arquivo | criar/renomear/duplicar/mover/excluir | PRESERVADA COM ALTERAÇÕES | Rust + UI | — |
| Atualizações, onboarding, telemetria | — | iguais | PRESERVADA | handlers presentes | — |
| Fluxos na janela Tauri real (abrir/criar/clonar projeto, worktree, pwd, editar/salvar, reinício) | — | — | **NÃO VALIDADA** | sessão macOS **bloqueada** (`CGSSessionScreenIsLocked=true`); webview não pinta | repetir com sessão desbloqueada (checklist abaixo) |

## Componentes órfãos
- `terminal/TerminalWorkspace.tsx` (criado pelo Codex como substituto do `ConsoleWorkspace`; **sem importadores e sem testes**): continha apenas a grade 1/2/3 colunas e criação de até 6 terminais, **sem** a restauração de sessões e sem estado compartilhado. A única lógica que faltava (restaurar sessões) foi recuperada no hook novo; a grade é remoção deliberada. Cópia preservada em `legacy-backup-redesign/TerminalWorkspace.codex.tsx.txt`; arquivo removido do código ativo.
- `BrowserPane`, `NotesPane`, `LogsPane`: religados (ver matriz). `SettingsPage` é carregado por `import()` (falso órfão).

## Arquivos alterados nesta reconciliação
Novos: `components/terminal/use-restore-terminals.ts` (+ teste), `components/regression-tools.test.tsx`. Alterados: `App.tsx`, `stores/workspace-tabs-store.ts`, `layout/{Sidebar,WorkspaceTabBar}`, `projects/{ProjectTree,ProjectCard}`, `settings/{SettingsPage,SettingsCategories}`, `layout/Sidebar.test.tsx`. Removido (com backup): `terminal/TerminalWorkspace.tsx`.

## Testes
| Verificação | Referência (Etapa 1) | Agora |
|---|---|---|
| TypeScript, ESLint | ok | ok |
| Frontend | 128 | **201** (42 arquivos) |
| Rust (`cargo test`) | 72 | **86** |
| Build, `cargo check`, clippy `-D warnings`, `cargo fmt --check`, `git diff --check` | ok | ok |

Novos testes de regressão: restauração de terminais vivos (limite 6, sem duplicar), abas de ferramenta singleton, `NotesPane`/`BrowserPane`, Configurações→SSH com terminal e projeto remoto, Configurações→sala de agentes, "Iniciar agente" no cartão.

## Pendências
1. **Checklist na janela real (sessão desbloqueada, banco QA descartável):** abrir pasta existente, criar projeto, clonar repositório descartável, criar worktree, abrir Canvas/Chat/Terminal, `pwd`, criar/editar/salvar arquivo, fechar e restaurar abas, alternar projetos, reiniciar o app QA e conferir persistência.
2. Rename de canvas (backend) e listagem de repositórios GitHub (existia no `GitPanel` antigo).
3. Decidir se a grade de terminais em colunas deve voltar como opção.
4. Ao reiniciar, o app sempre abre o projeto mais recente (como antes), não o último ativo.

## Riscos restantes
- Fluxos nativos (diálogos de pasta, PTY por UI, restauração após reinício) só têm cobertura de testes com backend simulado e Rust com disco real.
- Estado do editor agora é por projeto: abrir arquivos de um canvas aparece nos outros do mesmo projeto.
- Processo do Codex segue ativo na máquina; nenhum arquivo meu foi alterado por ele durante esta tarefa.

## A Cactos IDE está segura para a segunda etapa?
**Sim, com ressalva.** As regressões comprovadas na lógica (SSH nas Configurações, ferramentas órfãs, restauração de terminais, "Iniciar agente") foram corrigidas com testes; todas as verificações automatizadas passam acima da referência. A ressalva é a validação na janela Tauri real, que não foi possível por bloqueio de sessão: recomendo rodar o checklist acima antes de depender da Etapa 2 em produção. (A Etapa 2 já está implementada neste mesmo working tree — ver `REDESIGN_PAINEL_DIREITO_STATUS_BAR.md`.)
