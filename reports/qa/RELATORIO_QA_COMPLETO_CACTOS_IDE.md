# Relatório de QA completo — Cactos IDE

**Data:** 2026-10-24
**Escopo:** auditoria somente leitura da aplicação; sem implementação, migração, publicação, agente real, conta externa ou VPS.
**Conclusão:** não aprovada para distribuição Alpha externa. Há evidência automatizada de componentes e contratos, mas não foi possível conduzir uma sessão de usuário na janela Tauri. Também foi reproduzida falha de assinatura nos bundles macOS disponíveis.

## 1. Resumo executivo

O repositório contém um monorepo pnpm com desktop Tauri 2 (Rust + React/TypeScript), API Node com SQLite, landing web e módulos locais para PTY, projetos, Git, SSH, Canvas/workflows, agentes e Task Hub. `HEAD` é `870a48248712b2eb9c900cbebaf7cf3fa24ca3d6`, branch `main`, versão declarada `0.1.0`, macOS arm64. O worktree já estava substancialmente alterado: **82 entradas modificadas/não rastreadas** antes dos testes; esse número permaneceu 82. Nenhuma alteração de código foi feita nesta auditoria; apenas estes três relatórios foram criados.

Resultados automatizados nesta rodada:

- 32 testes Vitest desktop passaram em 14 arquivos.
- 20 testes Node/API passaram com `TMPDIR=/tmp/cactos-qa` e bancos de teste isolados.
- 56 testes Rust passaram com `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target`.
- ESLint, TypeScript, builds Vite isolados, `api:check`, Cargo check/Clippy/fmt, `pnpm audit --prod` e `git diff --check` passaram.
- **Não houve E2E da aplicação desktop.** A tentativa de localizar uma janela da Cactos IDE falhou (`cgWindowNotFound`); existem múltiplos bundles/apps com o mesmo bundle identifier. Abrir um deles poderia usar o `app_data_dir` real. A decisão segura foi não iniciar outro processo.
- `codesign --verify --deep --strict` falhou nos três bundles macOS encontrados: debug `Cactos IDE.app`, debug `Workflow IDE.app` e release `Cactos IDE.app`. Todos mostram assinatura ad hoc, sem Team ID, sem recursos selados.

## 2. Ambiente e método

- macOS arm64; Node `v24.21.0`; pnpm `10.28.0`.
- Ferramentas: Vitest/jsdom, ESLint, TypeScript, Vite, Node `node:test`, Cargo, rustfmt, Clippy, `codesign`, Git.
- Diretório QA: `/tmp/cactos-qa`. Bundles Vite e target Rust isolados foram direcionados para esse diretório. Não foi removido conteúdo preexistente do diretório temporário.
- Testes API executam o servidor em subprocesso e usam SQLite em diretórios temporários; não foram usadas credenciais reais nem banco de produção.
- Inspeção visual: indisponível nesta sessão. Não há screenshot e nenhuma tela é classificada como visualmente aprovada.
- Push, deploy, releases, instalações, sincronização externa, hosts SSH e agentes reais não foram iniciados.

## 3. Evidências automatizadas

| Comando/checagem | Resultado observado | Alcance/limite |
|---|---|---|
| `pnpm --filter @cactos-ide/desktop lint` | PASSOU | ESLint sem avisos fatais. |
| `pnpm --filter @cactos-ide/desktop exec vitest run` | PASSOU: 32 testes, 14 arquivos | Componentes React em jsdom e lógica TypeScript; não é automação da janela Tauri. |
| `pnpm --filter @cactos-ide/desktop exec tsc --noEmit -p tsconfig.app.json` | PASSOU | Verificação TypeScript sem gerar build no projeto. |
| `pnpm --filter @cactos-ide/desktop exec vite build --outDir /tmp/cactos-qa/desktop-dist` | PASSOU | Bundle de frontend isolado. Aviso de chunk JS ~1,12 MB; `zod` contém comentários PURE removidos pelo Rollup. |
| `pnpm --filter @cactos-ide/web exec tsc --noEmit` | PASSOU | Verificação TypeScript da landing. |
| `pnpm --filter @cactos-ide/web exec vite build --outDir /tmp/cactos-qa/web-dist` | PASSOU | Bundle web isolado. |
| `TMPDIR=/tmp/cactos-qa pnpm api:check` | PASSOU | Syntax check dos módulos API declarados no script. |
| `TMPDIR=/tmp/cactos-qa pnpm api:test` | PASSOU: 20 testes | Testes de API com DB temporário; não comprovam OAuth com provedores reais. |
| `pnpm audit --prod` | PASSOU: nenhuma vulnerabilidade conhecida | Estado do lockfile no momento da auditoria; não substitui revisão de reachability ou auditoria de código. |
| `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo test` | PASSOU: 56 testes | Lógica Rust; inclui testes locais de paths, Git descartável, migrations em memória, parsing e contratos. Não inicia agentes nem SSH real. |
| `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo check` | PASSOU | Compilação do crate desktop. |
| `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo clippy --all-targets --all-features -- -D warnings` | PASSOU | Sem warnings Clippy. |
| `cargo fmt --check` | PASSOU | Formatação Rust. |
| `git diff --check` | PASSOU | Sem erros de whitespace no diff rastreado. |
| `codesign --verify --deep --strict <bundle>` | FALHOU: exit 1 nos 3 bundles | Erro: “code has no resources but signature indicates they must be present”. `codesign -dv` informa `Signature=adhoc`, `TeamIdentifier=not set`, `Sealed Resources=none`. |

### Capturas e evidências visuais

Nenhuma captura foi criada: não houve janela disponível para interação segura. A falha `cgWindowNotFound` e a ambiguidade de múltiplos apps com bundle ID `dev.workflowide.desktop` impediram selecionar uma instância identificável sem risco de abrir a instalação ligada aos dados locais reais.

## 4. Matriz resumida de funcionalidade real

Detalhamento dos casos está em [MATRIZ_TESTES_CACTOS_IDE.md](MATRIZ_TESTES_CACTOS_IDE.md); checklist em [CHECKLIST_FUNCIONAL_CACTOS_IDE.md](CHECKLIST_FUNCIONAL_CACTOS_IDE.md).

| Área | Situação QA |
|---|---|
| Compilação, lint, contratos locais | **PASSOU** nos comandos discriminados acima. |
| Navegação Canvas/Terminal/Chat | **PARCIAL**: teste de componente confirma abas/modos; não testado numa sessão desktop. |
| Workspaces e projetos | **PARCIAL**: há cobertura Rust de validação de caminhos e testes de estado; criar/abrir/fechar/reabrir pela interface não foi executado. |
| Explorador/editor/arquivos | **NÃO EXECUTADO** como fluxo de usuário; não houve manipulação de arquivos do projeto real ou fixture via UI. |
| Terminal/PTY | **PARCIAL**: implementação e lógica têm cobertura, mas PTY interativo, Ctrl+C e sessões na janela não foram exercitados. |
| Chat e agentes | **PARCIAL/BLOQUEADO**: contratos e UI em jsdom; nenhum agente real foi autorizado ou executado. Streaming real não validado. |
| Canvas multiagente | **PARCIAL**: configuração/persistência e regras de workflow testadas; fluxo implementador→revisor→QA real não executado. |
| Git local | **PARCIAL**: parser e teste em repositório temporário; stage/commit por UI e fluxos completos não foram operados manualmente. Push remoto não testado. |
| SSH remoto | **BLOQUEADO** para teste real: não havia VPS autorizada. Testes de quoting/validação não comprovam conexão/edit remoto. |
| Task Hub | **PARCIAL/BLOQUEADO**: builders de ações GitHub/Trello/Notion têm testes; OAuth, sync real, paginação/rate limits e tarefas de contas reais não foram testados. Jira não aparece como conector implementado. |
| Linguagens/SDKs | **PARCIAL**: detecção por manifestos e tarefas sugeridas cobertas em Rust; highlighting, LSP/DAP, autocomplete, debug e build real por stack não foram validados em runtime. |
| Conta/onboarding | **PARCIAL/BLOQUEADO**: testes de componente/API cobrem alguns estados; OAuth, e-mail, recuperação de ponta a ponta e login desktop compartilhado precisam de homologação e credenciais. |
| MFA administrativo | **FALHA DE DESENHO / ALTO**: API usa `CACTOS_ADMIN_TOTP_SECRET` global; teste confirma rate limit, não MFA individual. |
| Landing/Admin | **PARCIAL**: build e 20 testes API aprovados; navegador real, RBAC em serviço publicado, métricas com eventos reais e MFA individual não validados. |
| Downloads protegidos | **PARCIAL**: rotas e grants têm cobertura de código, mas não houve transferência autenticada real a partir da landing. |
| Updater | **PARCIAL/BLOQUEADO**: lógica de estados/semver em testes; sem endpoint, artefato assinado válido, instalação ou reinício real. |
| Assinatura macOS | **FALHOU** nos bundles examinados; não distribuir estes artefatos. |
| Windows/Linux | **NÃO EXECUTADO**: sem runner/instalação nesta auditoria. |

## 5. Bugs, riscos e severidade

1. **CRÍTICO para distribuição — assinatura macOS não verificável.** Reproduzido com `codesign --verify --deep --strict`; assinatura ad hoc e sem Team ID. Instalação/notarização/updater em macOS não estão comprovados.
2. **ALTO — MFA global compartilhado entre administradores.** O servidor consulta um único `CACTOS_ADMIN_TOTP_SECRET`, não há enrollment/fatores vinculados a cada conta. A própria suíte só testa bloqueio por tentativas, não segurança individual.
3. **ALTO — ausência de validação E2E desktop.** Nenhuma jornada de projeto/editor/PTY foi executada na janela Tauri; builds e testes jsdom não substituem interação com WebView e plugins nativos.
4. **ALTO — OAuth, e-mail e autorização admin sem homologação externa.** Provedores e callback/cookies precisam de configuração/contas de teste; status real de expiração/revogação e MFA não comprovado.
5. **ALTO — Canvas multiagente sem prova ponta a ponta.** Os testes cobrem regras locais, não passagem real de artefatos/contexto entre fornecedores ou retorno de revisão.
6. **ALTO — Remote SSH não testado contra servidor autorizado.** Reconexão, filesystem, PTY, Git e agente remoto não foram comprovados numa VPS.
7. **MÉDIO — Task Hub sem validação de sincronização real.** Os testes são de contrato/request builder; não comprovam permissões, cursores, rate limits ou divergências em contas reais. Jira Cloud não foi identificado como implementado.
8. **MÉDIO — editor e explorador sem teste de integridade via interface.** Não foi validado salvamento, dirty state, renomeação, operações de arquivo ou hashes antes/depois.
9. **MÉDIO — updater sem teste de artefato assinado e instalação.** Manifestos e lógica local não comprovam o ciclo update/restart nem preservação de sessões.
10. **MÉDIO — compatibilidade multiplataforma não comprovada.** Mac arm64 é o único ambiente observado; Windows, Linux e macOS Intel não foram validados.

Não houve bugs de UI reproduzidos por interação, pois a interface não pôde ser aberta nesta sessão. Não classifiquei ausência de teste como bug reproduzido.

## 6. O que está apto a teste externo

Somente **testes técnicos internos e isolados** dos componentes e contratos que passaram. Não recomendo distribuir os bundles macOS examinados nem convidar usuários externos para testar fluxos que dependem de autenticação, MFA, updater, agentes ou SSH sem homologação dedicada.

Para iniciar um alpha controlado: resolver assinatura macOS; implementar MFA individual; provisionar ambiente de homologação com OAuth/e-mail; preparar conta de teste e fixture; permitir escolher `app_data_dir` isolado; então executar sessões manuais/E2E em macOS e runners Windows/Linux.

## 7. Limitações e próximos passos

- Para E2E desktop, fornecer uma build QA cujo diretório de dados seja redirecionável e uma janela identificável; ou autorizar explicitamente o uso de uma conta de sistema/macOS isolada. Sem isso, a inicialização poderia abrir/migrar dados do perfil existente.
- Para agentes, aprovar uso de CLIs em projeto descartável e identificar quais estão autenticados. Nenhum foi executado nesta auditoria.
- Para SSH/Task Hub/OAuth, disponibilizar ambiente e contas de homologação, nunca segredos de produção.
- Para updater, fornecer endpoint de homologação e artefatos assinados com chave de teste, sem publicar release.
- Para Windows/Linux/Intel, executar CI nos respectivos runners e guardar logs de build/instalação.
- Screenshots e medições de CPU/memória ficam pendentes de janela e harness de profiling.

## 8. Integridade do repositório

`HEAD`: `870a48248712b2eb9c900cbebaf7cf3fa24ca3d6`; branch `main`. O worktree permaneceu com 82 entradas alteradas/não rastreadas. Nenhum arquivo de código foi editado por esta auditoria; foram criados apenas os três relatórios QA solicitados. Não houve limpeza, commit, push ou operação remota.

## Aditivo — diagnóstico da sessão e correções posteriores (25/10/2026)

Este aditivo atualiza o estado atual; os registros anteriores de janela inacessível e sessão visualmente acessível continuam como histórico das respectivas tentativas. A build QA continua viva (PID 67095, bundle `dev.cactoside.qa`) e associada ao domínio gráfico `gui/501`. O SQLite aberto pelo processo fica em `/tmp/cactos-qa/app-data/workflow-ide.sqlite3`. O WindowServer enumera a janela QA principal, label `main`, 1249 × 859, `onscreen=1`; o app não está oculto (`NSRunningApplication.isHidden=false`) e não está ativo. A config QA define 1440 × 920, mínimo 1000 × 680, sem `visible:false` ou `minimized:true`.

Na checagem atual, `CGSSessionScreenIsLocked=1`; a superfície `loginwindow` cobre o display de 1470 × 956 e CUA retorna `cgWindowNotFound`. Há processos WebKit GPU e WebContent. O banco foi aberto durante `initialize_runtime`, invocado pelo frontend. Isso comprova a criação da janela e avanço da inicialização WebView/runtime, mas **não comprova a renderização visual do conteúdo nem que a janela está acessível atrás da tela bloqueada**. A superfície antiga de 137 × 149 px não aparece na enumeração atual e não foi atribuída.

Não foi reproduzido defeito de criação da janela Tauri; nenhum código de lifecycle da janela foi alterado. Para liberar a verificação visual é necessário desbloqueio manual local do macOS; nenhuma senha foi solicitada ou utilizada.

Correções locais posteriores: MFA administrativo individual com migration aditiva preparada (não aplicada em produção); rótulo de plataforma via SO/arquitetura nativos; contenção horizontal do painel Workflows ainda sem inspeção visual; AuthGate fail-closed em modos de distribuição e validação correspondente no workflow de release. Regressão atual: desktop 35/35, Rust 57, API 21/21, lint, builds desktop/web, `api:check`, `cargo fmt/check/clippy`, `pnpm audit --prod` (zero vulnerabilidades conhecidas) e `git diff --check` passaram. OAuth visual, MFA visual, E2E da janela após o lock, assinatura/notarização e Windows/Linux reais permanecem pendentes.
# Aditivo de validação — 24/10/2026

Esta seção atualiza a auditoria anterior sem apagar seu histórico. Worktree conferido antes do trabalho: 85 entradas modificadas/não rastreadas; `HEAD` permaneceu `870a48248712b2eb9c900cbebaf7cf3fa24ca3d6`. A alteração local desta rodada ficou restrita ao caminho debug/QA em `apps/desktop/src-tauri/src/lib.rs`; nenhum commit, push, deploy, migração remota ou release foi realizado.

Foi compilado um bundle debug em `/tmp/cactos-qa/rust-target/debug/bundle/macos/Cactos IDE QA.app`, com `CFBundleIdentifier=dev.cactoside.qa`, `Cactos IDE QA` como nome e diretórios de dados/configuração/cache/log dedicados em `/tmp/cactos-qa`. O identificador WKWebView do build debug QA também é distinto. O processo QA iniciou e criou SQLite/WAL somente em `/tmp/cactos-qa/app-data`; o processo instalado pessoal continuou separado. Contudo, macOS/automação reportou zero janelas para o processo QA, inclusive após nova abertura. Logo, **nenhum fluxo visual/E2E foi executado**. O bundle QA também não passa `codesign --verify --deep --strict` (erro: `code has no resources but signature indicates they must be present`); não é artefato distribuível.

## Testes adicionais desta rodada

| Comando/checagem | Resultado |
|---|---|
| `pnpm --filter @cactos-ide/desktop lint` | PASSOU |
| `pnpm --filter @cactos-ide/desktop test` | PASSOU: 32/32 |
| `pnpm --filter @cactos-ide/desktop build` | PASSOU; aviso de chunk JS ~1.12 MB e comentários PURE de dependência |
| `pnpm web:build` | PASSOU |
| `pnpm api:check` | PASSOU |
| `pnpm api:test` | PASSOU: 20/20; testes de MFA continuam cobrindo segredo global/rate limit, não MFA individual |
| `pnpm audit --prod` | PASSOU: nenhuma vulnerabilidade conhecida reportada |
| `cargo fmt --check --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASSOU |
| `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASSOU |
| `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings` | PASSOU |
| `git diff --check` | PASSOU |
| `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASSOU: 56/56 |

`cargo fmt --check` executado inicialmente na raiz falhou porque não há `Cargo.toml` nesse diretório; repetido com `--manifest-path` correto e passou. O build QA inicial compilou após corrigir a atribuição do identificador WKWebView para o tipo `[u8;16]` esperado pela versão Tauri usada.

## Atualização dos problemas conhecidos

- **MFA individual: COM DEFEITO / não corrigido.** A API continua lendo `CACTOS_ADMIN_TOTP_SECRET` global. Os testes existentes não demonstram enrollment, fator cifrado por conta, revogação, recuperação, nem MFA individual nas rotas administrativas. Não foi feita migração de produção nem implementada uma solução incompleta que pudesse bloquear o acesso administrativo.
- **Assinatura macOS: COM DEFEITO / não corrigido.** O bundle QA debug ad hoc falhou na verificação de assinatura. Certificado Developer ID, Team ID e credenciais de notarização não foram encontrados/configurados e não podem ser inventados. Nenhum instalador foi publicado.
- **Desktop E2E: BLOQUEADO.** O processo QA e o banco isolado inicializaram, mas nenhuma janela foi enumerada; o controlador gráfico retornou `cgWindowNotFound`. Canvas, Terminal, Chat, editor, projetos e navegação não foram exercitados como usuário.
- **Agentes, OAuth, GitHub remoto, Task Hub com contas reais, SSH, updater instalado e instalação cross-platform: BLOQUEADOS/NÃO EXECUTADOS**, por falta de janela e/ou autorização, credenciais e infraestrutura de homologação.

## Aditivo — retomada visual e diagnóstico da janela QA (25/10/2026)

O estado deste aditivo substitui as afirmações anteriores de que a janela QA não era enumerável: após a sessão gráfica ficar acessível, o app `dev.cactoside.qa` abriu uma janela `Cactos IDE QA` com URL `tauri://localhost` e árvore de acessibilidade React presente. A captura ao vivo mostrou a interface desktop. Portanto, a janela principal é criada; não há evidência atual de defeito de criação de janela Tauri. O histórico anterior capturava a tela de bloqueio, então o bloqueio de sessão gráfica é a explicação mais consistente para a automação anterior não encontrar janela, embora os registros disponíveis não permitam provar qual sessão específica produziu a superfície de 137×149 px. Essa superfície permanece sem identificação conclusiva.

Na retomada, a janela permaneceu no perfil QA isolado (`dev.cactoside.qa`, dados em `/tmp/cactos-qa`). Foi encontrado e corrigido um defeito independente: Monaco usava o loader CDN padrão, incompatível com a CSP desktop (`script-src 'self'`). A IDE ficava indefinidamente em “Carregando arquivo…”. Monaco e workers agora são empacotados localmente. Build da UI e novo bundle QA abriram; o editor renderizou, aceitou edição e salvou `QA Editor Test.tsx`. O conteúdo foi confirmado no disco (SHA-256 `95ab8a1ef833937e590c589ef2073bab62a84aa26c753c75428355a8713cda52`) e permaneceu visível após fechar/reabrir a build QA.

Também foi corrigido o fluxo local de criação de projeto para criar uma nova pasta segura no destino e exibir erro em caso de falha; o projeto de teste com espaço e `#` foi criado e reapareceu após reinício. `pwd` foi executado em PTY real e mostrou `/private/tmp/cactos-qa/CACTOS QA - Projeto #1`. Um workflow manual de teste persistiu no banco e reapareceu na interface após reinício. Chat abriu com histórico local vazio; nenhum prompt foi enviado a agentes reais. Configurações abriu; updater informou honestamente que este build não tem endpoint/chave configurados.

Limites: não há fluxo de importação/exportação de arquivo distinto de abrir/salvar observado; isso fica não demonstrado/não implementado na interface testada. Agentes reais, SSH, OAuth, Task Hub externo, update instalado, Git remoto e operações de rede não foram executados. A captura visual também mostrou conteúdo do painel lateral de Workflows mais largo que a área disponível, com rolagem horizontal; registrar como defeito de layout para correção posterior. A plataforma exibida nas configurações é `MacIntel`, apesar do host ser Apple Silicon; precisa investigação/correção separada.

Regressão executada após as correções: `pnpm --filter @cactos-ide/desktop lint` PASSOU; `pnpm --filter @cactos-ide/desktop test` PASSOU (32/32); `pnpm --filter @cactos-ide/desktop build` PASSOU; `cargo fmt --check --manifest-path apps/desktop/src-tauri/Cargo.toml` PASSOU; `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml` PASSOU (56/56); `cargo check` PASSOU; `cargo clippy --all-targets --all-features -- -D warnings` PASSOU; `git diff --check` PASSOU. Cargo commands usaram o manifest e target QA indicados.

## Aditivo — gateway de downloads e Jira Task Hub (25/10/2026)

- Download autenticado agora resgata o grant com `UPDATE ... WHERE consumed_at IS NULL AND expires_at > ?` antes de buscar o artefato, evitando replay concorrente. A transferência usa streams com backpressure; conteúdo não é acumulado integralmente em memória. Falhas upstream/transferência são registradas sem texto de erro sensível e pedem um novo grant; nome de arquivo preserva apenas extensões allowlist e respostas recebem `Cache-Control: no-store`/`nosniff`.
- E2E local isolado: API e SQLite temporários, manifesto temporário e um servidor HTTP de artefato em loopback. Duas requisições concorrentes do mesmo grant produziram uma resposta 200 com bytes idênticos, uma resposta 401 e apenas um fetch upstream. Nenhum serviço ou conta de produção foi usado.
- Jira Cloud: conector de leitura implementado com OAuth 3LO compartilhado pelo backend, seleção site → projeto → issues, validação dos identificadores/URLs e paginação limitada. Testes de unidade/contrato cobrem o fluxo via transporte injetado; isso não equivale a OAuth ou sincronização com conta Atlassian real. App compartilhado e credenciais ainda não configurados.
- Regressão: `pnpm --filter @cactos-ide/api check` PASSOU; `pnpm --filter @cactos-ide/api test` PASSOU (42/42); desktop lint/test/build passaram (36 testes), landing build passou, Rust fmt/test/check/clippy passaram (59 testes), `pnpm audit --prod` sem vulnerabilidades conhecidas e `git diff --check` PASSOU. Testes visuais, OAuth Atlassian real, assinatura/notarização e update instalado continuam pendentes.

## Aditivo — nova verificação da janela QA (25/10/2026)

- Estado observado: `dev.cactoside.qa` continua ativo (PID 67095), UID 501, associado ao domínio LaunchServices `application.dev.cactoside.qa...` da sessão gráfica `gui/501`. O System Events relata processo `visible=true`, `frontmost=true`, `background only=false`, porém `count windows=0`; portanto AppleScript/CUA não enumeram a janela.
- A enumeração nativa `CGWindowListCopyWindowInfo` encontrou uma superfície do PID 67095 intitulada `Cactos IDE QA`, layer 0, alpha 1, bounds **1249×859** em (221,33). Isso comprova que a janela principal existe no WindowServer; não corresponde à superfície histórica de 137×149 px.
- Há processos `com.apple.WebKit.GPU`, `WebKit.WebContent` e `WebKit.Networking`, além do subprocesso de terminal pertencente ao app. A configuração Tauri declara uma janela `main` com 1440×920, mínimo 1000×680, sem `visible:false` ou `minimized`; o bundle executado informa `dev.cactoside.qa` e executable `cactos-ide`.
- A captura local [`/tmp/cactos-qa-window.JLzsTJ/screen.png`](/tmp/cactos-qa-window.JLzsTJ/screen.png) mostra a tela de bloqueio do macOS. Logo, a sessão bloqueada impede a interação visual e é consistente com `cgWindowNotFound`, embora o WindowServer ainda enumere a janela do app. Nenhuma tentativa de desbloqueio ou contorno foi feita.
- Conclusão: **não há evidência de falha de criação da janela Tauri**; processo e janela existem. A renderização útil do frontend permanece não comprovada nesta sessão bloqueada — processos WebKit não bastam para provar que React terminou de renderizar. Não alterei o código de lifecycle da janela nem reiniciei o app.
- Ações de QA que continuam pendentes: desbloqueio manual local e reaquisição da janela por CUA; então confirmar conteúdo/árvore AX e continuar os testes de interface. As verificações automatizadas locais atuais passaram: desktop 36/36 + lint/build, API 47/47 + check, Rust 59/59 + fmt/check/Clippy, web build, auditoria de produção sem vulnerabilidades conhecidas e `git diff --check`.

## Aditivo — interação funcional na janela QA (26/10/2026)

A sessão gráfica foi reconsultada via CUA. `dev.cactoside.qa` estava em execução e `getApp` retornou a janela `Cactos IDE QA`, árvore de acessibilidade completa e `tauri://localhost`; screenshots ao vivo mostraram o React renderizado. O perfil do projeto permaneceu em `/tmp/cactos-qa`, no projeto descartável `CACTOS-QA-TEST` (`/private/tmp/cactos-qa/CACTOS QA - Projeto #1`).

| Caso | Resultado observado |
|---|---|
| Janela e frontend | PASSOU nesta sessão: janela QA enumerável pelo CUA, controles acessíveis e telas renderizadas. |
| Editor/Explorer | PASSOU parcialmente: arquivo Markdown novo criado, aberto no Monaco, editado e salvo; árvore refletiu o arquivo e o estado visual mudou de “Alterado” para “Salvo”. Reabertura após reiniciar não testada nesta rodada. |
| Terminal | PASSOU: PTY real mostrou `pwd` no projeto QA com espaços no caminho e `git --version` retornou `git version 2.54.0 (Apple Git-157)`. Um comando mal concatenado retornou erro de uso e o shell permaneceu responsivo. |
| Canvas/Workflows | PASSOU apenas abertura/navegação: Canvas e painel de workflow renderizaram; workflow QA previamente persistido apareceu. Não iniciei workflow nem agente. |
| Chat | PASSOU apenas abertura/navegação: estado vazio e agentes locais detectados foram mostrados. Nenhuma mensagem foi enviada a agente real; histórico não foi validado após reinício. |
| Configurações | PASSOU abertura visual do modal e leitura da seção Aparência. Persistência de alteração de preferência não testada. |
| Criação duplicada no Explorer | FALHOU antes da correção: ao tentar criar `QA Editor Test.tsx`, já existente na raiz do projeto QA, a UI mostrou “Não foi possível criar o arquivo.” e não explicou o conflito. |

Correção local: o backend agora retorna erro de conflito claro `já existe um arquivo neste caminho: <caminho>` sem sobrescrever conteúdo, e o Explorer converte erros Tauri serializados como string em mensagens visíveis. Cobertura: teste Rust de não sobrescrita/conteúdo preservado e teste do componente para erro string. O bundle QA atualmente aberto não foi recompilado/reiniciado após essa correção, portanto a mensagem corrigida está validada por testes e build, mas ainda **não foi confirmada visualmente no bundle atualizado**.

Regressão após a correção: desktop 47/47 testes, lint e build aprovados; Rust 66/66, `cargo check`, fmt e Clippy aprovados; `git diff --check` aprovado. Avisos do build: chunk principal acima de 500 kB e comentários `@__PURE__` removidos pelo Rollup em dependência Zod. Não houve execução de agente, chamada OAuth, acesso remoto, push, publicação ou alteração fora do projeto QA e arquivos locais do código.

Não armazenamos screenshots em arquivo nesta rodada; as capturas foram evidência visual fornecida pela sessão CUA. Continuam não executados: restart QA com verificação de persistência, exportação distinta de salvar, fluxo real do Canvas, envio a agentes, histórico Chat após reinício, integrações externas, OAuth, SSH, updater assinado, assinatura/notarização e E2E Windows/Linux.
