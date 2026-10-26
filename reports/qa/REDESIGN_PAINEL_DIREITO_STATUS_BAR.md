# Redesign — painel direito, Git, explorador, processos, terminal global e barra de status (Etapa 2)

Data: 26/10/2026 · Escopo: `apps/desktop` (React + Tauri/Rust). Sem commit, push, deploy, conexão SSH real, agente pago ou alteração em projetos reais. `apps/web`, `apps/admin`, `services/api` e a Etapa 1 não foram refeitos.

## 1. Inventário (antes)
- Painel direito com 10 ícones (Arquivos, Git, Agentes, Tarefas, Inspetor, Monitoramento, Navegador, SSH, Workflows, Depuração).
- Explorador navegava por pasta (clicar numa pasta **substituía** a listagem). Git: lista simples + diff textual. Processos: só os iniciados pela IDE.
- Backend sem: busca com opções/cancelamento, criar pasta/renomear/excluir/copiar, descartar, numstat, comparação de branches, amend, identidade Git, descoberta de portas, encerramento seguro.
- Sem terminal global; barra inferior com texto estático.

## 2. O que foi entregue
**Backend (Rust, módulos novos `workspace_tools.rs` e `host_processes.rs`)**: `search_content` (literal/regex/caixa/palavra, `.gitignore`, ignora binários, >2 MiB, não-UTF-8, `.env`/chaves, `.git`/`node_modules`, cancelável, grep remoto via SSH), `search_file_names`, `cancel_search`, `create_directory`, `rename_path`, `delete_path`, `copy_path`, `reveal_in_file_manager`, `git_numstat`, `git_file_diff`, `git_discard`, `git_identity`, `git_refs`, `git_compare`, `git_show_file_at`, `git_check_ignored`, `git_commit(amend)` (só se o último commit não foi enviado), `list_listening_ports`, `terminate_host_process`. Dependência nova: `regex`.

**Painel direito**: somente **Arquivos | Git | Processos** (`RightPanelTabs`, setas, tooltips, ⌘⇧E/G/Y, aba persistida por workspace). Agentes, Tarefas, Workflows e Depuração viraram **abas centrais de ferramenta** (menu de comandos e atalhos; Tarefas no menu esquerdo); SSH segue em Configurações/seletor de host; navegador permanece como nó do Canvas; o Inspetor (placeholder estático) foi removido.

**Arquivos**: árvore inline virtualizada (expande vários ramos, persiste expansão, linhas-guia), carregamento sob demanda, estados carregando/erro/vazio, symlinks marcados e não expansíveis, ocultos/ignorados, selos Git M/A/D/R/U/! (U ≠ conflito, staged com ponto), menu de contexto (novo arquivo/pasta inline, renomear F2, duplicar, mover, copiar caminho, revelar, excluir com confirmação), bloqueio quando há arquivo aberto e não salvo. Busca **Nomes** e **Conteúdo** (Aa, palavra inteira, regex) com debounce, cancelamento, realce e abertura na linha.

**Git**: branch → upstream, ahead/behind, fetch/pull/push **sempre com confirmação**, seções Conflitos/Staged/Não staged/Não rastreados com +/−, filtros, busca, lista/árvore, stage/unstage/descartar (confirmação), diff no editor (HEAD) ou texto (excluídos), compositor de commit (identidade validada, amend, commit+push), comparação com branch base (merge-base, sem rede), Criar PR com revisão e confirmação, geração de mensagem por IA com **prévia exata do diff, exclusão de segredos e consentimento**.

**Processos**: portas TCP em escuta reais (PID, bind, uptime, pasta → projeto), agrupadas por processo, filtros Meus/Do projeto/Todos, polling configurável (manual/5/10/30 s, só com a aba visível, timers limpos), abrir `http://localhost:porta` só para binds locais em portas web, copiar endereço, **encerrar** com diálogo (processo/PID/host/portas/impacto), SIGTERM primeiro, SIGKILL só com nova confirmação, assinatura anti-reuso de PID, bloqueio de sistema/outros usuários/própria IDE e ancestrais. Mantém os processos iniciados pela IDE.

**Terminal global**: botão flutuante arrastável (mouse e Shift+setas), posição persistida e sempre dentro da janela, padrão fora do painel direito; janela movível/redimensionável/minimizável, PTY real do backend existente com cwd = pasta do usuário (configurável em `globalTerminalCwd`), "Global · Local Mac", host SSH só por escolha explícita, fechar com sessão viva pede confirmação.

**Barra de status**: uma linha com host, projeto·branch (↑↓, nº de alterações), agentes detectados com sessões ativas e **cota "—/Indisponível"**, alertas (conflitos, atualização), contadores; overflow "Mais" e itens visíveis configuráveis.

## 3. Verificações
| Item | Resultado |
|---|---|
| `tsc -b`, `eslint --max-warnings 0` | passaram |
| `vitest` | **40 arquivos, 194 testes** (antes desta etapa: 30/128) |
| `vite build` (produção) | passou |
| `cargo test` | **86 testes** (+14), incl. servidor Python real em porta descartável detectado e encerrado, `.gitignore`, binários, segredos, symlinks, amend, compare |
| `cargo clippy -D warnings`, `cargo fmt --check`, `git diff --check` | passaram |

QA visual no navegador (Brave + CDP, IPC simulado — **fixtures de QA, não produto**): `assets/etapa2/`. Arraste do launcher e persistência foram exercitados com mouse real (CDP).

## 4. Classificação por requisito
| Requisito | Estado |
|---|---|
| Painel direito com 3 abas, resize, persistência, remoção de atalhos duplicados | IMPLEMENTADO E TESTADO (jsdom + navegador) |
| Árvore inline, multi-ramo, expansão persistida, lazy, virtualização | IMPLEMENTADO E TESTADO |
| Selos Git por arquivo/pasta (U ≠ conflito) | IMPLEMENTADO E TESTADO |
| Ações do menu de contexto (novo, renomear, duplicar, mover, copiar caminho, excluir) | IMPLEMENTADO E TESTADO (Rust com disco real; UI com backend simulado) |
| Revelar no gerenciador de arquivos | IMPLEMENTADO NÃO TESTADO |
| Operações de arquivo e busca em projetos **SSH** | IMPLEMENTADO NÃO TESTADO (sem host autorizado) |
| Busca por nome e por conteúdo (literal/regex/caixa/palavra, cancelamento, limites) | IMPLEMENTADO E TESTADO |
| Respeitar `.gitignore` / ignorar binários, grandes, segredos | IMPLEMENTADO E TESTADO (Rust) |
| Git: seções, +/−, filtros, stage/unstage, descarte com confirmação | IMPLEMENTADO E TESTADO |
| Git: diff lado a lado/inline no Monaco existente; excluídos em texto | IMPLEMENTADO E TESTADO |
| Stage **por trecho (hunk)** | IMPLEMENTADO E TESTADO (ver §8) |
| Commit com validação de identidade, amend seguro, commit+push | IMPLEMENTADO E TESTADO |
| Comparar com ref base ("Ver como árvore", merge-base, sem rede) | IMPLEMENTADO E TESTADO |
| Fetch/pull/push com confirmação | IMPLEMENTADO E TESTADO (UI); operação de rede real NÃO TESTADA |
| Criar PR (revisão + confirmação, bloqueios) | IMPLEMENTADO E TESTADO (UI); publicação real NÃO TESTADA (sem autorização) |
| Mensagem de commit por IA (prévia, exclusão de segredos, consentimento) | IMPLEMENTADO NÃO TESTADO com agente real (pode gastar cota); lógica de segurança testada |
| Recursos Git novos em projetos SSH | PARCIAL: indisponíveis com mensagem explicativa (status/stage/commit/fetch/pull/push seguem os comandos remotos antigos) |
| Processos: listagem real de portas, bind, uptime, projeto | IMPLEMENTADO E TESTADO (Rust com listener real; UI simulada) |
| Encerrar processo/porta com confirmação, SIGTERM→SIGKILL, anti-PID reuse, proteções | IMPLEMENTADO E TESTADO |
| Pausar/Retomar processos | IMPLEMENTADO E TESTADO em macOS/Linux (SIGSTOP/SIGCONT; ver §8); Windows indisponível |
| Processos/portas em host remoto | BLOQUEADO: mostra "indisponível" (sem descoberta remota; Windows também indisponível) |
| Terminal global (botão arrastável, janela, PTY, host explícito, confirmação ao fechar) | IMPLEMENTADO E TESTADO (store/launcher/UI); PTY real **não exercitado pela janela** |
| Barra de status: agentes reais, sessões, host, branch, alertas, overflow, preferências | IMPLEMENTADO E TESTADO |
| Uso/cota/reset de agentes | BLOQUEADO: nenhum CLI suportado expõe esses dados de forma autorizada; a UI exibe "Indisponível" e já renderiza dados verificados (testado com dados injetados) |
| Grok/Cursor e outros na barra | PARCIAL: aparecem se o backend detectar o adaptador (hoje Claude, Codex, Gemini) |
| Windows/Linux (descoberta de portas) | PARCIAL: Linux/macOS via `lsof`; Windows indisponível com mensagem |

## 5. Não validado / limitações
- **E2E na janela Tauri real: NÃO VALIDADO nesta etapa.** O app QA (`dev.cactoside.qa.etapa2`, banco descartável com repositório Git temporário) abriu, mas o webview não pintou (janela cinza/inativa; mesma limitação de sessão registrada em relatórios anteriores). Nada foi clicado nele.
- (Resolvido em §8) Campo de `globalTerminalCwd` em Configurações → Terminal.
- `StatusBar` oculta itens por largura medindo o DOM; testado só com utilitário puro e em jsdom (sem layout).
- No navegador de QA o xterm registra `reading 'dimensions'` em desenvolvimento (StrictMode); não afeta o build.
- Arquivos legados com alterações não commitadas removidos e salvos como `.txt` em `legacy-backup-etapa2/` (RightPanel, FileExplorer, GitPanel, ProcessPanel e testes, App). O worktree create/GitHub repositories do GitPanel antigo foram substituídos (criação de worktree continua no diálogo da sidebar).
- Concorrência: o processo do Codex continuou ativo, mas nenhum arquivo meu foi alterado por ele nesta etapa; reverifiquei antes de integrar. O arquivo órfão `terminal/TerminalWorkspace.tsx` da etapa anterior segue sem uso.
- Duas ações de encerramento de processos foram bloqueadas pelo classificador de permissões; encerrei apenas os PIDs que eu mesmo iniciei.

## 6. Arquivos principais
Novos: `src-tauri/src/{workspace_tools,host_processes}.rs`; `src/components/{right-panel,global-terminal,status-bar}/*`; `shared/{ContextMenu,VirtualList}.tsx`; `lib/{workspace-tools,git-status-map,file-tree,diff-secrets,ports}.ts`; `stores/{right-panel,repo-status,global-terminal}-store.ts`; `styles/{right-panel,status-terminal}.css`; testes correspondentes. Modificados: `App.tsx`, `lib.rs`, `Cargo.toml`, `workspace-tabs-store`, `shortcuts`, `WorkspaceTabBar`, `main.tsx`, `test-setup.ts`. Removidos: `RightPanel`, `FileExplorer`, `GitPanel`, `ProcessPanel` antigos.

## 7. Próximos passos
1. Exercitar na janela real (sessão desbloqueada): expandir `.github/workflows`, stage/commit, iniciar servidor descartável e encerrá-lo pelo painel, `pwd` no terminal global.
2. Campo de `globalTerminalCwd` em Configurações → Terminal.
3. Stage por hunk; descoberta de portas remota via SSH (com autorização); integração de cota quando algum provedor oferecer API/CLI oficial.

## 8. Estabilização e validação (26/10/2026)

### 8.1 Diagnóstico do WebView em branco
| Verificação | Resultado |
|---|---|
| Sessão gráfica | `CGSSessionScreenIsLocked = true` e `IOConsoleLocked = Yes` (conferido de novo nesta tarefa). Com o console bloqueado o WKWebView não compõe nem pinta janelas; o processo Tauri sobe normalmente (janela cinza, semáforos inativos). |
| Frontend | O mesmo bundle renderiza completo no Brave headless via CDP (capturas em `assets/etapa2/`), `vite build` passa e `dist/index.html` referencia `/assets/index-*.js` (resolvido pelo protocolo do Tauri com `frontendDist: ../dist`). Sem erro de caminho de asset. |
| Backend | Os 92 testes Rust exercitam PTY, Git, busca, arquivos e processos reais; nenhum depende de janela. |
| Dev × bundle QA | Ambos usam `tauri.conf.json` (CSP, janela `Overlay`) e só diferem em `devUrl` × `frontendDist`; nenhuma divergência de configuração encontrada. |
| Achado separado (não causa a tela em branco) | A CSP (`style-src 'self' 'unsafe-inline'`, `font-src 'self' data:`) bloqueia as fontes Geist carregadas do Google Fonts por `index.html`; a UI cai na fonte do sistema. Não alterei a CSP (afrouxá-la é decisão de segurança); a correção segura é embarcar as fontes localmente. |

**Conclusão:** a janela em branco é **limitação da sessão gráfica bloqueada**, não falha do aplicativo. Nenhum código foi alterado por causa dela.

### 8.2 Funcionalidades recuperadas
Comparei `legacy-backup-etapa2/` (RightPanel, FileExplorer, GitPanel, ProcessPanel, App) com o código atual pelas chamadas de backend: nada novo foi perdido. As únicas ausências são nomes de manipuladores locais (`createFile` → `createProjectFile` no explorador novo) e o formulário de worktree do GitPanel antigo (substituído por `CreateWorktreeDialog`; a lista de repositórios GitHub segue como pendência). `terminal/TerminalWorkspace.tsx` já foi comparado, salvo em `legacy-backup-redesign/TerminalWorkspace.codex.tsx.txt` e removido na reconciliação anterior (sem importadores nem testes); nenhum backup foi apagado.

### 8.3 Funcionalidades concluídas
- **Stage/unstage por trecho**: comando `git_apply_hunk` (`git apply --cached --recount [--reverse]`) altera somente o índice. Valida o patch: um único arquivo, sem renomeação/modo/novo/removido, sem binário, caminho dentro do projeto, até 256 KiB. Na UI, ícone "Escolher trechos" por arquivo abre `HunkStageDialog` com cada trecho, contagem +/− e botão por trecho, spinner, erro real do Git e mensagem de sucesso. Nova lib `diff-hunks.ts`.
- **Pausar/retomar processos próprios**: comando `pause_host_process` (SIGSTOP/SIGCONT, confirmação do estado via `ps`). **Pausar ≠ encerrar**: o item "Pausar processo (não encerra)" mantém o processo vivo e as portas ocupadas; "Parar processo…" continua separado, com confirmação e SIGTERM→SIGKILL. SIGKILL nunca é usado para pausar. Mesmas proteções do encerramento: assinatura anti-reuso de PID, bloqueio de sistema, outro usuário, própria IDE e ancestrais. Encerrar um processo pausado envia SIGCONT antes do SIGTERM. UI mostra chip "pausado", ponto âmbar, carregamento e feedback.
- **Diretório inicial do terminal global**: campo em Configurações → Terminal; valida a pasta no backend antes de gravar, vazio = pasta do usuário, mensagem de erro/sucesso. Nova preferência tipada `globalTerminalCwd`.

### 8.4 Testes reais executados (disco, Git, PTY e processos reais; sem janela, por causa do bloqueio de sessão)
| Roteiro | Evidência |
|---|---|
| Expandir `.github/workflows`, pesquisar arquivos e conteúdo (respeitando `.gitignore`), criar pasta/arquivo, renomear, salvar, ver alterações, stage, unstage, commit | `fluxo_de_qa_em_repositorio_descartavel` (repo temporário `git init`, removido ao final) |
| Stage e unstage por trecho; reaplicação falha sem corromper o índice; patches perigosos rejeitados | `stage_e_unstage_por_trecho_atualizam_somente_o_indice`, `rejeita_patches_perigosos_ou_fora_do_escopo` |
| Terminal global: shell real fora de projetos, `pwd` = pasta escolhida, redimensionar, Ctrl+C | `terminal_global_executa_pwd_fora_de_projetos_com_ctrl_c_e_resize` |
| Servidor local descartável (Python, `127.0.0.1:0`): detectar porta, pausar, retomar, encerrar (porta liberada), recusar assinatura divergente, recusar própria IDE e PID 1 | `pausa_e_retoma_...`, `nao_pausa_a_propria_ide...`, `encerra_somente_o_servidor_descartavel...` |
| Alternar projetos, abas por projeto, reinício (reload) e persistência | QA no navegador com IPC simulado (Etapa 1/reconciliação); **não** repetido na janela real |
| Nenhum push, pull, fetch ou PR; nenhum dado real alterado; arquivos temporários removidos pelos próprios testes | — |

**Não validado na janela Tauri real** (sessão bloqueada): clique na UI de verdade, diálogos nativos, restauração após reiniciar o app QA. Os fluxos acima validam o backend; a UI usa testes de componentes e o harness de navegador.

### 8.5 Testes automatizados
| Verificação | Antes | Agora |
|---|---|---|
| TypeScript, ESLint `--max-warnings 0` | ok | ok |
| Vitest | 194 (40 arquivos) | **212 (45 arquivos)** |
| Build de produção | ok | ok |
| `cargo test` | 86 | **92** |
| `cargo check`, clippy `-D warnings`, `cargo fmt --check`, `git diff --check` | ok | ok |

Novos: `diff-hunks.test.ts`, `HunkStageDialog.test.tsx` (4), pausa/erro em `ProcessPanel.test.tsx` (2), `GlobalCwdSetting.test.tsx` (2); Rust: 6 testes (hunks, patches, pausa, proteção, PTY global, fluxo QA). Testes existentes preservados.

### 8.6 Arquivos alterados
Rust: `host_processes.rs` (estado `stat`, `paused`, `set_paused`, `pause_host_process`), `workspace_tools.rs` (`git_apply_hunk`), `lib.rs` (registro de comandos, teste de PTY). Frontend: `lib/{workspace-tools,diff-hunks}.ts`, `right-panel/{ProcessPanel,GitChangesList,GitPanel,HunkStageDialog}.tsx`, `settings/{preferences,catalog}.ts`, `settings/SettingsCategories.tsx`, `styles/shell.css`, testes.

### 8.7 Pendências e riscos
1. Rodar o roteiro completo na janela real com a sessão desbloqueada (UI, diálogos nativos, reinício).
2. Embarcar as fontes Geist localmente (CSP bloqueia Google Fonts).
3. Pausa de processos indisponível no Windows; descoberta de portas remota via SSH continua bloqueada (exige autorização).
4. Stage por trecho em projetos SSH e arquivos novos/removidos não é suportado (mensagem explicativa); trechos muito grandes (>256 KiB) são recusados.
5. Pausar um servidor deixa conexões pendentes; o usuário é avisado de que as portas continuam ocupadas.
6. Lista de repositórios GitHub do GitPanel antigo e rename de canvas seguem pendentes.
