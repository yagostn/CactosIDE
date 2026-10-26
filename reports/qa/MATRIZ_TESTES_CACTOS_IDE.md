# Matriz de testes — Cactos IDE

**Escala:** PASSOU = executado com resultado positivo; FALHOU = falha reproduzível; PARCIAL = cobertura indireta/parcial; BLOQUEADO = depende de acesso/ambiente/autorização; NÃO EXECUTADO = sem evidência desta rodada; NÃO IMPLEMENTADO = ausência no código examinado. Componentes React em jsdom não contam como E2E desktop.

## Identificação da execução

| Campo | Evidência |
|---|---|
| Commit | `870a48248712b2eb9c900cbebaf7cf3fa24ca3d6` |
| Branch | `main` |
| Estado inicial | 82 entradas Git modificadas/não rastreadas; preservadas. |
| SO/arquitetura | macOS arm64 |
| Versão declarada | `0.1.0` |
| Diretório temporário | `/tmp/cactos-qa` |
| Aplicação desktop aberta | NÃO. `getApp("Cactos IDE")` falhou com `cgWindowNotFound`; bundle ID é ambíguo entre instalação e builds locais. `app_data_dir` é usado pelo runtime para SQLite. |

## Casos de teste automatizados executados

| ID | Caso/Comando | Resultado | Evidência/limite |
|---|---|---|---|
| AUTO-01 | ESLint desktop | PASSOU | `pnpm --filter @cactos-ide/desktop lint`; exit 0. |
| AUTO-02 | Vitest desktop | PASSOU | 14 arquivos, 32 testes; jsdom, sem janela Tauri. |
| AUTO-03 | TypeScript desktop | PASSOU | `tsc --noEmit -p tsconfig.app.json`. |
| AUTO-04 | Bundle desktop | PASSOU | Vite para `/tmp/cactos-qa/desktop-dist`; aviso de chunk JS >500 kB e comentários PURE do Zod. Não foi bundle instalável Tauri. |
| AUTO-05 | TypeScript web | PASSOU | `pnpm --filter @cactos-ide/web exec tsc --noEmit`. |
| AUTO-06 | Bundle web | PASSOU | Vite em `/tmp/cactos-qa/web-dist`. |
| AUTO-07 | API syntax/check | PASSOU | `pnpm api:check`. |
| AUTO-08 | API tests | PASSOU | `TMPDIR=/tmp/cactos-qa pnpm api:test`; 20/20; SQLite temporário. |
| AUTO-09 | Dependency audit | PASSOU | `pnpm audit --prod`: nenhuma vulnerabilidade conhecida. |
| AUTO-10 | Rust tests | PASSOU | `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo test`; 56/56. |
| AUTO-11 | Rust check | PASSOU | Mesmo target QA; exit 0. |
| AUTO-12 | Rust clippy | PASSOU | `--all-targets --all-features -- -D warnings`; exit 0. |
| AUTO-13 | Rust fmt | PASSOU | `cargo fmt --check`; exit 0. |
| AUTO-14 | Git whitespace check | PASSOU | `git diff --check`; exit 0. |

## Casos de integração/artefato

| ID | Caso | Resultado | Passos/evidência |
|---|---|---|---|
| INT-01 | Testes da API contra DB local isolado | PASSOU | Os testes Node iniciam a API em subprocesso com `CACTOS_API_DATABASE` temporário; 20 passaram. Não há provedor externo. |
| INT-02 | Aplicar migrations SQLite em memória | PASSOU | Coberto por teste Rust `aplica_todas_as_migrations_em_sqlite_em_memoria`. Não executada migration em DB persistente. |
| INT-03 | Segurança de path/traversal | PASSOU (lógica) | Testes Rust `rejeita_traversal_fora_do_projeto`, `resolve_arquivo_dentro_do_projeto`, `rejeita_caminho_git_fora_do_projeto`; não é operação na UI. |
| INT-04 | Git em repo temporário | PASSOU (lógica) | Teste Rust `executa_comandos_git_em_projeto_temporario`; nenhuma operação remota. |
| INT-05 | Repositório/workspace via UI | NÃO EXECUTADO | Não foi criado `CACTOS-QA-TEST` na interface para evitar qualquer possível efeito na instalação real. |
| INT-06 | CLI de agente real | BLOQUEADO | Prompt exige autorização explícita; nenhum agente foi iniciado. |
| INT-07 | OAuth GitHub/Google/Trello/Notion | BLOQUEADO | Sem conta/credencial homologada autorizada. |
| INT-08 | Remote SSH | BLOQUEADO | Sem servidor descartável/host autorizado. |
| INT-09 | Atualização in-app | BLOQUEADO | Sem endpoint de teste e artefato assinado válido. |
| INT-10 | Assinatura dos bundles macOS | FALHOU | `codesign --verify --deep --strict` em 3 apps disponíveis retorna 1: “code has no resources but signature indicates they must be present”. `codesign -dv` informa ad hoc e Team ID ausente. |
| INT-11 | Instalação Windows/Linux/macOS Intel | NÃO EXECUTADO | Sem runners/VMs nessa auditoria. |

## Matriz de requisitos por fluxo do usuário

| Área | Evidência de código/teste | Status QA | Critério ainda necessário |
|---|---|---|---|
| Inicialização/app shell | React component tests; compilação | PARCIAL | Abrir janela QA com armazenamento isolado; restart. |
| Criar/importar/abrir/fechar projeto | Testes de caminhos, não jornada UI | NÃO EXECUTADO | Fixture com espaços/Unicode/projeto grande via interface. |
| Workspaces/múltiplos projetos | Testes de store/isolamento pontuais | PARCIAL | Alternar, fechar, reabrir e reiniciar sem mistura. |
| File Explorer | Sem E2E nesta execução | NÃO EXECUTADO | Criar/renomear/mover/excluir arquivo descartável, conferir hash. |
| Editor/Monaco | Build e dependência auditada | NÃO EXECUTADO | Abrir/editar/salvar/dirty-state/múltiplas abas e atalhos. |
| Linguagens/frameworks | Testes Rust de manifestos e catálogo | PARCIAL | Instalar toolchains/LSP de teste e validar editor, diagnóstico/build. |
| PTY local | Código e testes Rust de parsing/limites | PARCIAL | Terminal nativo interativo, streaming, resize, Ctrl+C, múltiplas tabs. |
| Chat | 2 testes de componente, contratos | PARCIAL | Execução com agente autorizado, streaming e cancelamento. |
| Canvas/workflows | Componente e 56 testes Rust | PARCIAL | Executar fluxo completo real com aprovação/retry e logs. |
| Detecção de agentes | Testes de catálogo/overrides | PARCIAL | Detectar CLI no host e validar versão/auth/execução sem prompt edit. |
| Git local | Parser/segurança e repo temporário Rust | PARCIAL | UI status/diff/stage/commit/branch/conflito. |
| Git remoto/GitHub PR | Contratos/endpoints unitários | BLOQUEADO | Conta de teste e permissão explícita; nenhuma escrita remota realizada. |
| Remote SSH | Tests de quoting/escopo | BLOQUEADO | VPS de QA: conexão, filesystem, terminal, git, desconexão/reconexão. |
| Task Hub GitHub/Trello/Notion | Builders/request tests | PARCIAL | OAuth/sync/limite/paginação e gravação confirmada em contas sandbox. |
| Jira Cloud | Sem conector constatado | NÃO IMPLEMENTADO | Nenhum. |
| Conta/onboarding/landing | Unit/API/build | PARCIAL | OAuth, email, recuperação e sessão integrados em homologação. |
| Admin/MFA | Rate limit global testado | FALHOU (MFA individual) | Fator individual, enrollment, recovery, revogação e teste RBAC admin/user. |
| Métricas de download | Código diferencia autorização/início/fim de resposta | PARCIAL | Teste integração de transferência cancelada/concluída; instalação permanece não mensurável sem evento cliente. |
| Updater | Semver e dialogs testados | PARCIAL | Manifesto assinado, download, assinatura, restart, dados preservados. |
| Assinatura/notarização macOS | `codesign` reproduz falha | FALHOU | Developer ID, signing/notarização e verificação CI em artefato distribuível. |
| Estabilidade/performance | Sem perfil de sessão real | NÃO EXECUTADO | App aberto em fixture; registrar memória/CPU/tempos via instrumento. |
| Acessibilidade visual | Testes DOM limitados | NÃO EXECUTADO | Navegação teclado, foco, leitor de tela, contraste e telas responsivas. |

## Itens sem evidência

Não há screenshot; não há gravação de sessão real; não há execução de agente; não há autenticação de provedor; não há PR criado; não há host remoto acessado; não há instalação/atualização em OS nenhum nesta rodada. Esses itens não podem ser contados como aprovação.
# Casos adicionais — 24/10/2026

| Caso | Método/evidência | Resultado |
|---|---|---|
| Compilação desktop QA com identidade própria | `tauri build --debug --bundles app --config /tmp/cactos-qa/tauri.qa.conf.json`; `Info.plist` | PASSOU: `Cactos IDE QA`, bundle ID `dev.cactoside.qa` |
| Isolamento de persistência | Diretório temporário configurado; inspeção de processos e arquivos | PARCIAL: SQLite/WAL nasceu em `/tmp/cactos-qa/app-data`; nenhum banco pessoal foi aberto/modificado por este build |
| Janela QA visível | System Events/CUA/macOS | FALHOU: processo ativo, zero janelas, `cgWindowNotFound`; bloquear todos os E2E visuais |
| Lint, frontend tests, builds, API tests, audit, Rust check/fmt/clippy | Comandos registrados no aditivo do relatório QA | PASSOU nos resultados listados; Rust unit tests ainda em execução no momento de registro |
| Verificação de assinatura QA | `codesign --verify --deep --strict` no `.app` debug | FALHOU: sem recursos conforme assinatura ad hoc; não distribuir |
| MFA individual | Inspeção de `requireAdmin` e testes API | COM DEFEITO: valida um segredo TOTP global de ambiente; sem enrollment individual |
| Canvas, editor, projetos, PTY, Chat, agentes | Interação desktop | NÃO EXECUTADO por ausência de janela |
| Git remoto, Task Hub real, SSH, OAuth, updater instalado | Homologação externa | BLOQUEADO por credenciais/ambiente/autorizações ausentes; não simulados |

## Aditivo — execução desktop real (25/10/2026)

| Caso | Resultado | Evidência |
|---|---|---|
| Sessão e janela QA | PASSOU agora; investigação anterior permanece historicamente inconclusiva sobre a superfície 137×149 | `getApp` encontrou janela `Cactos IDE QA`, URL `tauri://localhost`, elementos da aplicação acessíveis; sessão não estava mais na tela de bloqueio |
| Monaco no bundle QA | CORRIGIDO E VALIDADO | Reprodução: “Carregando arquivo…” indefinido; causa: loader padrão CDN bloqueado pela CSP. Após empacotar Monaco/workers, editor acessível e editável |
| Edição e salvamento TSX | PASSOU | Texto visível no editor; botão Salvar habilitado e após salvar desabilitado; conteúdo em disco com SHA-256 `95ab8a1ef833937e590c589ef2073bab62a84aa26c753c75428355a8713cda52` |
| Criação de projeto | CORRIGIDO E VALIDADO | Criado via interface em `/tmp/cactos-qa/CACTOS QA - Projeto #1`; registro persistido no SQLite QA e reapareceu após reinício |
| Terminal PTY | PASSOU | `pwd` mostrado na captura como `/private/tmp/cactos-qa/CACTOS QA - Projeto #1` |
| Workflow Canvas | PASSOU (persistência apenas) | Workflow Manual `QA Flow Persistência` com 1 etapa `codex`/implementador reapareceu após reinício; execução não iniciada |
| Chat | PARCIAL | UI e popover de histórico renderizados, sem conversas; nenhum agente invocado nem mensagem enviada |
| Settings/updater | PASSOU (estado de indisponibilidade) | seção abriu e reportou falta de chave pública/endpoint; não houve download ou update |
| Import/export de arquivos | NÃO IMPLEMENTADO/NÃO DEMONSTRADO | Não foi encontrado/testado fluxo próprio de import/export; arquivo de projeto aberto/salvo normalmente |
| Agentes, OAuth, SSH, Task Hub externo, Git remoto | BLOQUEADO/NÃO EXECUTADO | Sem execução de agente ou serviços externos nesta rodada |
| Layout painel Workflows | COM DEFEITO visual reproduzido | Captura da janela mostrou conteúdo do painel lateral ultrapassando a largura e rolagem horizontal |
| Identificação da plataforma | CORRIGIDO EM CÓDIGO; NÃO REVALIDADO VISUALMENTE | Desktop consulta `platform_info` nativo (SO + arquitetura); `formatPlatformLabel` distingue Apple Silicon/Intel. A observação `MacIntel` permanece como evidência histórica anterior à correção; falta reabrir a janela QA e conferir o rótulo atualizado. |

## Aditivo — MFA administrativo individual (25/10/2026)

| Requisito/caso | Status | Evidência atual |
|---|---|---|
| Fator individual por conta | CORRIGIDO E VALIDADO (API isolada) | Teste cria dois admins, inscreve segredos distintos e verifica que o segundo não herda MFA do primeiro |
| Segredo cifrado e vinculado ao usuário | CORRIGIDO E VALIDADO | AES-256-GCM com AAD por user ID; teste confirma que texto claro não está no DB |
| Inscrição/ativação com reautenticação | CORRIGIDO E VALIDADO (API) | Senha errada negada; TOTP confirma o enrollment antes de habilitar |
| Recovery codes | CORRIGIDO E VALIDADO (API) | Dez códigos aleatórios; consumo comprovado como único; hashes no DB |
| Replay, rate limit e política de disable | CORRIGIDO E VALIDADO (API) | Replay negado, cinco erros bloqueiam; policy required recusa desativação |
| Rotas protegidas e fail-closed | CORRIGIDO E VALIDADO (API) | Sem enrollment, sem chave ou sem migração, admin não acessa; legado global não concede acesso |
| Migração | PREPARADA, NÃO APLICADA | `services/api/migrations/001_admin_mfa_individual.sql`; teste confirma que API não executa DDL no startup |
| Console MFA visual / browser E2E | NÃO EXECUTADO | TypeScript e `pnpm web:build` passaram; navegador QA não ficou acessível à automação |
| Homologação/produção e chave operacional | BLOQUEADO | Exige secret manager, backup, aplicação manual de migração e contas administrativas de homologação |

## Aditivo — estado atual da janela QA e correções (25/10/2026)

| Requisito/caso | Estado atual | Evidência e limite |
|---|---|---|
| Processo QA na sessão gráfica | PASSOU | `launchctl print gui/501/...` vincula bundle `dev.cactoside.qa` e PID 67095 à sessão GUI; app enumerado em execução. |
| Janela principal criada | PASSOU | WindowServer lista owner `Cactos IDE QA`, label `main`, 1249 × 859, `onscreen=1`; `hidden=false`, não ativa. |
| Acesso visual/controle CUA | BLOQUEADO | `CGSSessionScreenIsLocked=1`; `loginwindow` cobre o display e CUA retorna `cgWindowNotFound`. Nenhum contorno foi tentado. |
| Frontend/WebView | PARCIAL | WebKit GPU/WebContent ativos e SQLite QA aberto após `initialize_runtime`; renderização em pixels e árvore AX não verificadas nesta sessão bloqueada. |
| Superfície 137 × 149 px | NÃO IDENTIFICADA | Não aparece na enumeração atual; não há evidência que a vincule à janela principal. |
| Defeito de criação da janela | NÃO REPRODUZIDO | Configuração não define `visible:false`/`minimized`; janela principal real foi enumerada. Nenhuma correção de lifecycle foi necessária. |
| Política de login distribuído | CORRIGIDA E TESTADA (unit/build) | Modos production/custom exigem auth apesar de flag falsa/ausente; 35 testes desktop passam. Login E2E não validado. |
| Plataforma e Workflows | IMPLEMENTADO, NÃO VALIDADO VISUALMENTE | SO/arquitetura nativos e CSS de containment; testes/build passam, mas a janela está atrás do lock. |
| MFA individual | CORRIGIDO E VALIDADO (API isolada) | 21 testes API passam; migration preparada, não aplicada; walkthrough visual e homologação pendentes. |
| Regressão automatizada atual | PASSOU | Desktop 35, Rust 57, API 21; lint/build, `api:check`, `cargo fmt/check/clippy`, audit prod e diff-check. Não equivale a E2E visual. |

## Aditivo de status — 25/10/2026

As linhas acima preservam a fotografia histórica da auditoria; as evidências mais recentes são:

| Requisito | Status atual | Evidência/limite |
|---|---|---|
| Gateway de download autenticado | PASSOU (E2E local isolado) | API temporária + SQLite temporário + servidor de artefato loopback: mesmo grant em duas chamadas concorrentes resultou em 1×200, 1×401 e um único fetch upstream; bytes transmitidos conferidos. Não usou produção. |
| Stream/consumo de memória de instalador | PASSOU (integração local) | Artefato servido em chunks por stream; API usa backpressure em vez de `arrayBuffer()` integral. |
| Extensão/cache de download | PASSOU (teste local) | `.dmg` preservado em `Content-Disposition`; cache-control `no-store`; extensão restrita a allowlist. |
| Jira Cloud OAuth e sincronização | PARCIAL | URL OAuth e fluxo site → projeto → issues cobertos por testes de contrato/adaptador; não houve consentimento ou chamada a conta Atlassian real. App compartilhado/segredo pendentes. |
| API completa | PASSOU (escopo automatizado) | `api:check`; 42/42 testes. |
| Desktop/Rust regressão | PASSOU (automação) | Desktop 36/36 + lint/build; Rust 59/59 + fmt/check/clippy. Não comprova E2E visual nesta rodada. |
| Plataforma visual, OAuth real, SSH e atualização assinada | BLOQUEADO/NÃO EXECUTADO | Janela QA inacessível na sessão bloqueada; credenciais/infraestrutura externa de homologação não configuradas. |

## Aditivo de diagnóstico da janela — 25/10/2026

| Requisito | Status atual | Evidência/limite |
|---|---|---|
| Processo QA na sessão gráfica | PASSOU | PID 67095 (UID 501) está sob o domínio LaunchServices `application.dev.cactoside.qa...`, associado a `gui/501`. |
| Criação da janela Tauri | PASSOU | `CGWindowListCopyWindowInfo` enumera `Cactos IDE QA`, layer 0, alpha 1, bounds 1249×859 em (221,33). Configuração tem janela `main` 1440×920, sem ocultação/minimização explícita. |
| Acesso pela árvore de acessibilidade | NÃO EXECUTADO / BLOQUEADO | System Events relata `visible=true`, `frontmost=true`, mas `count windows=0`; CUA retorna `cgWindowNotFound`. |
| Tela/sessão visível | BLOQUEADO | Captura `/tmp/cactos-qa-window.JLzsTJ/screen.png` mostra a tela de bloqueio do macOS. Não houve tentativa de contornar/desbloquear. |
| Frontend React renderizado | NÃO VALIDADO | Existem processos WebKit GPU/WebContent/Networking, mas não foi possível inspecionar conteúdo ou árvore AX; processo WebKit não prova renderização completa. |
| Causa de janela ausente no CUA | PARCIALMENTE DIAGNOSTICADA | A janela existe no WindowServer e o bloqueio da sessão explica a falta de acesso; a causa exata da discrepância CGWindow/System Events/CUA não foi determinada. A janela de 137×149 px não foi encontrada nem atribuída. |
| Regressão automatizada local | PASSOU | Desktop 36/36 + lint/build; API 47/47 + check; Rust 59/59 + fmt/check/Clippy; build web; `pnpm audit --prod` sem vulnerabilidades conhecidas; `git diff --check`. Não equivale a E2E visual. |

## Aditivo CUA e correção — 26/10/2026

| Requisito | Status atual | Evidência/limite |
|---|---|---|
| Janela desktop QA e frontend | PASSOU nesta sessão | CUA enumerou `Cactos IDE QA`, `tauri://localhost` e controles React; capturas visuais na sessão não foram arquivadas no repositório. |
| Criar/editar/salvar arquivo no Monaco | PASSOU nesta sessão | `QA Pause Test.md` criado no projeto descartável, conteúdo editado/salvo e Explorer atualizado. Reabertura pós-restart não testada. |
| PTY local | PASSOU nesta sessão | `pwd` no diretório QA com espaços; `git --version` retornou versão real; shell permaneceu responsivo após erro de comando mal concatenado. |
| Canvas, Chat e Configurações | PASSOU navegação/renderização | Telas reais abertas; nenhum agente iniciado ou prompt enviado. Persistência de sessão/histórico pós-restart não testada. |
| Criar arquivo já existente | FALHA reproduzida; correção automatizada | UI mostrava erro genérico. Rust retorna conflito tipado e preserva conteúdo; Vitest confirma exibição de rejeição string. Falta confirmar no bundle QA atualizado. |
| Regressão após correção | PASSOU | Desktop 47 testes + lint/build; Rust 66 testes + check/fmt/Clippy; `git diff --check`. OAuth, SSH, updater e agentes reais seguem não executados. |
