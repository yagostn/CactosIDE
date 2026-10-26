# Checklist funcional QA — Cactos IDE

Status: **PASSOU**, **FALHOU**, **PARCIAL**, **BLOQUEADO**, **NÃO EXECUTADO**, **NÃO IMPLEMENTADO**. Um teste unitário/componente não equivale a uma jornada de usuário desktop.

## Ambiente e navegação

- [ ] **NÃO EXECUTADO** — abrir janela Tauri e capturar screenshot; a janela não foi encontrada e bundles são ambíguos.
- [x] **PASSOU** — testes de componente validam abas centrais e modos como estado separado (`CenterWorkspace.test.tsx`).
- [ ] **NÃO EXECUTADO** — persistência e restauração da última tela em reinício real.
- [ ] **NÃO EXECUTADO** — sidebar aberta/fechada, menus, tooltips, atalhos e layout em tamanhos distintos.

## Projetos, workspaces e arquivos

- [ ] **NÃO EXECUTADO** — criar/abrir/importar/fechar/reabrir `CACTOS-QA-TEST` na UI.
- [ ] **NÃO EXECUTADO** — caminhos com espaços, Unicode, projeto grande, múltiplos projetos/workspaces e isolamento visual.
- [x] **PASSOU (lógica)** — Rust valida caminho de projeto, traversal e destino de clone; não comprova UI.
- [ ] **NÃO EXECUTADO** — criar/renomear/mover/copiar/excluir arquivos e pastas via explorador.
- [ ] **NÃO EXECUTADO** — hashes antes/depois, arquivos vazios/grandes/especiais e recuperação de exclusão.
- [ ] **NÃO EXECUTADO** — dirty state, salvar, salvar como, fechar aba suja, undo/redo, busca/substituição e atalhos macOS.
- [ ] **NÃO EXECUTADO** — importar/exportar formatos. Não presumir recursos especiais além de abrir/salvar suportado pelo editor.

## Editor e linguagens

- [x] **PASSOU (contratos/testes)** — reconhecimento de manifestos/stack e classificação honesta de capacidades; Rust unit tests.
- [ ] **NÃO EXECUTADO** — highlighting visual por extensão, autocomplete, LSP, diagnóstico, formatter, debug e testes no editor em execução.
- [ ] **NÃO EXECUTADO** — JS/TS, Python, Java, C#, C/C++, Go, Rust, PHP, Ruby, Kotlin, Swift e Dart em projetos fixture.
- [ ] **NÃO EXECUTADO** — React/Next/Node/Nest/Angular/Vue/Nuxt/ASP.NET/Spring/Django/FastAPI/Laravel/Flutter e ferramentas listadas.
- [ ] **NÃO EXECUTADO** — reconhecimento de LSP/DAP instalados e execução de build/test por projeto.

## Terminal/PTy

- [x] **PASSOU (lógica)** — parsing/limites de replay de saída, quoting e contratos testados em Rust.
- [ ] **NÃO EXECUTADO** — PTY real na janela: `pwd`, `git --version`, `node --version`, `python3 --version`, entrada interativa, streaming e diretório.
- [ ] **NÃO EXECUTADO** — abas independentes, resize, foco, copy/paste, Ctrl+C, saída/código de processo e alternância de modo.
- [ ] **NÃO EXECUTADO** — comportamento da sessão após fechar e reabrir a IDE. Sessões/processos não devem ser presumidos retomáveis.

## Chat, agentes e Canvas

- [x] **PASSOU (componente)** — Chat mantém conversa sem colunas permanentes duplicadas (`ChatWorkspace.test.tsx`).
- [x] **PASSOU (componente)** — workflow persiste configuração estruturada, tentativas e condições; aprovação/configuração em UI testadas por componentes.
- [x] **PASSOU (lógica)** — seleção/classificação de adapters, regras de permissão, dependências/ciclos e reconciliação de run testadas em Rust.
- [ ] **BLOQUEADO** — enviar mensagem a agente autenticado, streaming real, cancelamento e contexto autorizado; não executar CLI real sem autorização.
- [ ] **BLOQUEADO** — fluxo real implementador→revisor→QA, relatório transferido, retry e aprovação manual; requer aprovação de agentes e fixture descartável.
- [ ] **NÃO EXECUTADO** — criar/conectar/remover nós, salvar/reabrir/duplicar/excluir workflow pela janela.
- [ ] **NÃO EXECUTADO** — pausas, retomada, cancelamento, histórico de execução e proteção de edições concorrentes por interação real.
- [ ] **NÃO EXECUTADO** — detectar/ativar/desativar/redetectar Codex, Claude, Gemini, OpenCode e Copilot na tela Ambiente.
- [ ] **NÃO APLICÁVEL/NÃO EXECUTADO** — entrada por voz: não comprovada como recurso funcional nesta sessão.

## Git, GitHub e SSH

- [x] **PASSOU (lógica local)** — status porcelain, parser de histórico, validação de clone e algumas operações Git em repositório descartável cobertos por Rust tests.
- [ ] **NÃO EXECUTADO** — status/diff/stage/unstage/commit/branches/conflict por UI.
- [ ] **BLOQUEADO** — fetch/pull/push e PR com conta de teste; nenhuma operação remota autorizada.
- [ ] **NÃO EXECUTADO** — clonar em diretório local escolhido pelo usuário pela UI.
- [x] **PASSOU (lógica)** — quoting e validação de caminho SSH testados; isso não prova transporte/conexão.
- [ ] **BLOQUEADO** — VPS real/descartável, terminal remoto, navegação/edição remota, Git/agentes remotos e reconexão.

## Task Hub

- [x] **PASSOU (contratos)** — builders de ações GitHub/Trello/Notion e formatos OAuth têm testes unitários.
- [ ] **BLOQUEADO** — conectar e sincronizar Issues/Projects, Trello ou Notion com contas autorizadas.
- [ ] **NÃO EXECUTADO** — listas, labels, checklists, atribuição, paginação, rate limit, token expirado e conflito de escrita em API real.
- [ ] **NÃO EXECUTADO** — vínculo de tarefa real a Canvas/Workspace e retorno verificável ao provedor.
- [ ] **NÃO IMPLEMENTADO (evidência no código disponível)** — Jira Cloud não aparece no catálogo/rotas implementadas nesta base examinada.

## Aditivo — situação atual em 25/10/2026

Os itens acima preservam o checklist histórico e devem ser lidos junto deste aditivo:

- [x] **PASSOU (E2E isolado)** — gateway autenticado emite grant e impede replay concorrente: duas chamadas no mesmo token produzem exatamente um download upstream e uma rejeição 401.
- [x] **PASSOU (integração local)** — transferência de instalador em stream/chunks, comparação exata dos bytes, cabeçalhos `no-store`/`nosniff` e extensão `.dmg` preservada.
- [x] **PASSOU (contratos/adaptador, sem conta real)** — Jira lista sites autorizados, depois projetos e issues, com validação de IDs, URLs e limites de paginação. Isso corrige o status histórico “não implementado”, mas OAuth/conta Atlassian real seguem **BLOQUEADOS** por configuração do app oficial compartilhado.
- [x] **PASSOU (automação local)** — API 42/42 e check; desktop 36/36, lint e build; Rust 59/59, fmt, check e Clippy; build web; audit de produção sem vulnerabilidades conhecidas; `git diff --check`.
- [ ] **NÃO EXECUTADO** — OAuth Atlassian, download de artefato hospedado fora de loopback, testes visuais atuais, instalação/assinatura/notarização/updater em sistema operacional real.

## Conta Cactos, landing e administração

- [x] **PASSOU (componente/API)** — AuthGate permite retry de API indisponível; API cobre health, login/bootstrap de teste, MFA rate limit e CORS em banco temporário.
- [x] **PASSOU (build)** — landing web compila isoladamente.
- [ ] **BLOQUEADO** — cadastro/login OAuth Google/GitHub, verificação/recuperação por e-mail e sessão compartilhada real; exige homologação/configuração.
- [ ] **NÃO EXECUTADO** — bloqueio de download observado no navegador para não autenticado e fluxo de download completo autenticado.
- [ ] **NÃO EXECUTADO** — RBAC em servidor publicado, usuários online/eventos de uso reais e segurança de rotas admin em deployment.
- [ ] **FALHOU / ALTO** — MFA por administrador não é individual; existe segredo global via `CACTOS_ADMIN_TOTP_SECRET`.
- [ ] **NÃO EXECUTADO** — console responsivo, filtros, leitor de tela, exportação e conteúdo visual com navegador real.

## Atualização e distribuição

- [x] **PASSOU (lógica)** — testes semver, estado e notas do updater em `updater.test.ts`/`UpdateDialog.test.tsx`.
- [ ] **BLOQUEADO** — endpoint/artefato assinado de homologação, progresso real, instalação, reinício e preservação de dados.
- [ ] **NÃO EXECUTADO** — preferência atualizações depois de reiniciar a IDE com estado real.
- [x] **FALHOU** — `codesign --verify --deep --strict` nos bundles macOS disponíveis; assinatura ad hoc.
- [ ] **NÃO EXECUTADO** — macOS Intel, Windows e Linux (build instalado, assinatura, execução e updater).

## Segurança, estabilidade, acessibilidade

- [x] **PASSOU** — `pnpm audit --prod`: nenhuma vulnerabilidade conhecida no lockfile auditado.
- [x] **PASSOU** — `git diff --check`, ESLint, TypeScript, Cargo fmt/check/Clippy.
- [ ] **NÃO EXECUTADO** — navegação teclado/leitor de tela/contraste e medições de memória/CPU.
- [ ] **NÃO EXECUTADO** — rede offline, CLI indisponível em execução real, falha SSH, crash/restart com sessão real.
- [ ] **NÃO EXECUTADO** — instalação e atualização de ponta a ponta em qualquer sistema.

## Aditivo de QA visual — 25/10/2026

- [x] **PASSOU** — janela QA visível, URL `tauri://localhost`, árvore da aplicação acessível na sessão gráfica desbloqueada.
- [x] **PASSOU** — navegação Canvas/Terminal/Chat e abertura de Configurações.
- [x] **PASSOU** — projeto descartável criado e persistido em caminho com espaços e `#`.
- [x] **PASSOU** — PTY local executou `pwd` e retornou o cwd do projeto descartável.
- [x] **CORRIGIDO E VALIDADO** — Monaco deixou de depender de CDN bloqueada pela CSP; editor abriu, recebeu texto, salvou e manteve conteúdo após reinício. Hash SHA-256 documentado no relatório de QA.
- [x] **PASSOU** — workflow manual e etapa pendente persistiram no SQLite QA e reapareceram na interface após reinício; execução do workflow não iniciada.
- [x] **PASSOU** — Chat e histórico local renderizados; nenhuma conversa existente. Nenhum agente real executado.
- [x] **PASSOU** — Configurações renderizou estados de updater indisponível por ausência de endpoint/chave; sem instalação tentada.
- [ ] **NÃO IMPLEMENTADO/NÃO DEMONSTRADO** — importação/exportação de arquivo independente; apenas criação/abertura/salvamento local foram exercitados.
- [ ] **BLOQUEADO** — resposta real no Chat/Canvas exige executar CLIs de agente; não autorizado nesta rodada.
- [ ] **NÃO EXECUTADO** — Git remoto, SSH, Task Hub externo, OAuth e ciclo de updater.
- [ ] **COM DEFEITO VISUAL** — painel lateral Workflows excedeu largura disponível na captura, exibindo rolagem horizontal.
- [ ] **CORRIGIDO EM CÓDIGO, NÃO REVALIDADO VISUALMENTE** — `platform_info` no Tauri fornece SO/arquitetura nativos e o formatador de Atualizações mapeia `aarch64` para Apple Silicon; conferir o rótulo na janela QA após reabertura. A observação `MacIntel` é histórica, anterior à correção.
- [ ] **BLOQUEADO** — assinatura Developer ID/notarização; o build QA debug continua não distribuível.

## Aditivo — segurança do console administrativo (25/10/2026)

- [x] **CORRIGIDO E VALIDADO (API isolada)** — MFA TOTP individual por administrador, com segredo cifrado e associado à conta.
- [x] **CORRIGIDO E VALIDADO (API isolada)** — reautenticação por senha para inscrição/desativação; TOTP obrigatório para ativar.
- [x] **CORRIGIDO E VALIDADO (API isolada)** — códigos de recuperação exibidos uma vez, armazenados por hash e consumidos uma vez.
- [x] **CORRIGIDO E VALIDADO (API isolada)** — rate limit, replay protection, elevação curta de sessão, auditoria e desativação bloqueada quando a política exige MFA.
- [x] **CORRIGIDO E VALIDADO** — servidor ignora segredo TOTP global legado e falha fechado sem chave ou migração.
- [x] **PREPARADA / NÃO APLICADA** — migration aditiva `services/api/migrations/001_admin_mfa_individual.sql`; startup não altera bancos existentes automaticamente.
- [ ] **NÃO EXECUTADO** — walkthrough visual do enrollment e recovery no browser; automação não conseguiu acessar a janela do navegador QA isolado.
- [ ] **BLOQUEADO** — implantação/homologação requer backup, migration manual, chave no secret manager e teste por administrador real de homologação.

## Resumo de aprovação

- Validados: testes automatizados discriminados no relatório; **não são E2E de usuário desktop**.
- Bloqueios críticos antes de alpha externo: assinatura macOS, MFA individual, janela/build com dados isolados e jornadas desktop E2E, homologação de OAuth/email, acesso autorizado a serviços/agentes e cobertura Windows/Linux.

## Atualização de evidências — 25/10/2026

- [x] **PASSOU — janela criada** — WindowServer enumera `main`, 1249 × 859, `onscreen=1`; processo QA mantém bundle ID e SQLite isolados em `/tmp/cactos-qa/app-data`.
- [ ] **BLOQUEADO — interação visual atual** — `CGSSessionScreenIsLocked=1`; `loginwindow` cobre a tela e CUA retorna `cgWindowNotFound`. Desbloqueio manual local é necessário; não contornar nem compartilhar credenciais.
- [ ] **PARCIAL — frontend** — processos WebKit ativos e `initialize_runtime` abriu o SQLite QA, mas renderização/árvore AX não foram verificadas sob a tela bloqueada.
- [ ] **NÃO IDENTIFICADA** — superfície previamente relatada em 137 × 149 px; não aparece na enumeração atual nem foi atribuída ao app.
- [x] **CORRIGIDO E VALIDADO (API isolada)** — MFA individual implementado e 21 testes API aprovados; migration não aplicada em produção e walkthrough visual pendente.
- [x] **CORRIGIDO EM CÓDIGO, NÃO VALIDADO VISUALMENTE** — plataforma usa arquitetura nativa e o painel Workflows contém overflow; confirmar visualmente após desbloquear.
- [x] **CORRIGIDO E VALIDADO (unit/build)** — AuthGate exige login em modos de distribuição mesmo com flag falsa/ausente.

## Aditivo de sessão QA — 25/10/2026

- [x] **PASSOU — janela Tauri criada** — WindowServer encontrou a janela do PID QA com título `Cactos IDE QA`, layer 0 e bounds 1249×859; configuração define janela `main` e não a oculta.
- [x] **PASSOU — processo associado à sessão gráfica** — UID 501, domínio LaunchServices `application.dev.cactoside.qa...`; System Events informa processo visível e frontmost.
- [ ] **BLOQUEADO — tela do macOS** — screenshot local `/tmp/cactos-qa-window.JLzsTJ/screen.png` mostra a tela de bloqueio. Nenhuma senha foi solicitada/usada e nenhum mecanismo de segurança foi contornado.
- [ ] **NÃO VALIDADO — renderização do frontend** — WebKit GPU/WebContent/Networking estão ativos, mas não foi possível ler conteúdo ou árvore de acessibilidade; CUA retorna `cgWindowNotFound` e AppleScript lista zero janelas.
- [ ] **NÃO IDENTIFICADA — superfície de 137×149 px** — não corresponde às bounds da janela principal enumerada nesta medição.
- [ ] **PRÓXIMA AÇÃO MANUAL** — desbloquear a sessão localmente e então repetir a captura/inspeção visual; não reiniciar ou interagir com a build QA enquanto a sessão permanecer bloqueada.

Regressão atual: desktop 35/35, Rust 57, API 21/21; lint/build desktop/web, `api:check`, `cargo fmt/check/clippy`, `pnpm audit --prod` (zero vulnerabilidades conhecidas) e `git diff --check` aprovados. Isso não significa prontidão Alpha: assinatura/notarização, OAuth real, SSH, agentes reais, update assinado, E2E desktop e Windows/Linux permanecem pendentes.

## Aditivo de execução visual — 26/10/2026

- [x] **PASSOU — janela e React QA**: `dev.cactoside.qa` e árvore AX disponíveis; screenshots CUA mostraram a janela principal.
- [x] **PASSOU — arquivo novo e Monaco**: criado, editado e salvo `QA Pause Test.md` no projeto descartável; estado visual atualizou para “Salvo”.
- [x] **PASSOU — PTY real**: `pwd` confirmou diretório QA com espaços; `git --version` retornou versão real; shell permaneceu responsivo após erro de argumento.
- [x] **PASSOU — navegação**: Canvas, Terminal, Chat e Configurações abriram na janela real. Canvas exibiu workflow QA existente; sem execução de agentes.
- [ ] **FALHOU e corrigido em código/testes — conflito de arquivo**: build QA aberta mostrou mensagem genérica ao tentar criar arquivo existente. Backend agora recusa sobrescrita com erro claro e UI mostra rejeição serializada; Rust/React cobertos por testes, mas correção ainda não confirmada visualmente no bundle QA atualizado.
- [ ] **NÃO EXECUTADO**: restart/persistência pós-reinício, fluxo Canvas real, Chat com agente, OAuth, conexões externas, atualização instalada e multiplataforma.
# Aditivo — rodada QA isolada 24/10/2026

Resultado atualizado com build QA temporário e verificações de código. Bundle: `/tmp/cactos-qa/rust-target/debug/bundle/macos/Cactos IDE QA.app`; identificador exclusivo verificado `dev.cactoside.qa`; SQLite criado apenas em `/tmp/cactos-qa/app-data`. Processo iniciado, mas sem janela macOS enumerável; portanto os itens de interação permanecem **NÃO EXECUTADOS**, não aprovados.

| Área | Status nesta rodada | Evidência/limite |
|---|---|---|
| Isolamento do perfil QA | PARCIAL | Bundle ID, app data e banco sob `/tmp/cactos-qa`; app iniciou. Diretórios opcionais de cache/config/log ainda não foram materializados por falta de acesso à janela. |
| Janela desktop e jornada visual | BLOQUEADO | AppleScript reportou zero janelas; CUA retornou `cgWindowNotFound`. |
| Lint e testes desktop | APROVADO | lint limpo; Vitest 32/32. Não substituem E2E Tauri. |
| Build desktop e web | APROVADO | Builds finalizados; desktop alerta bundle JS ~1.12 MB. |
| API | APROVADO (escopo de teste) | check sintático e 20/20 testes API; não prova OAuth/admin em serviço real. |
| Dependências produção | APROVADO (scanner) | `pnpm audit --prod`: nenhuma vulnerabilidade conhecida reportada. |
| Rust | APROVADO (compilação/estática) | `cargo check`, `cargo fmt --check` e Clippy passaram; `cargo test` estava pendente no corte do aditivo. |
| MFA individual | COM DEFEITO | Segredo global permanece; não corrigido nesta rodada. |
| Assinatura do bundle macOS QA | FALHOU | `codesign --verify --deep --strict`: assinatura QA ad hoc inválida para o bundle gerado. |
| Instalação/update autenticado, agentes, OAuth e SSH | BLOQUEADO/NÃO EXECUTADO | Sem janela, credenciais/contas sandbox e endpoint assinado de homologação. |
