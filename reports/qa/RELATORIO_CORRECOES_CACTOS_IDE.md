# Relatório de correções e validação — Cactos IDE

**Data:** 24/10/2026  
**Escopo:** preparar perfil QA isolado, executar testes locais seguros e corrigir pendências locais viáveis. Sem publicação, deploy, push, migração remota ou uso de credenciais reais.

## Resultado executivo

O build debug QA foi compilado com nome e bundle ID próprios e gerou seu SQLite em `/tmp/cactos-qa`, sem reutilizar o diretório da instalação pessoal. O processo foi iniciado, mas a janela Tauri não apareceu: o sistema enumerou zero janelas e a automação retornou `cgWindowNotFound`. Por isso, os testes funcionais de interface solicitados não puderam ser feitos e permanecem não executados.

As suítes automatizadas locais foram repetidas e passaram: 32 testes desktop, 20 API e 56 Rust, além de lint, builds, audit de dependências, `cargo check`, `cargo fmt`, Clippy e `git diff --check`. Isso não é prova de E2E. O defeito confirmado de MFA global permanece sem correção; a assinatura/notarização oficial macOS continua bloqueada por ausência de identidade/certificados Apple. Não recomendo distribuir Alpha externamente ainda.

## Diagnóstico inicial e preservação

- Branch `main`; `HEAD` `870a48248712b2eb9c900cbebaf7cf3fa24ca3d6`.
- Worktree estava com 85 entradas alteradas ou não rastreadas antes da rodada; mantidas, sem reset, clean ou commit.
- A fonte Tauri existente usa Tauri 2, Rust, React/TypeScript e SQLite local. Backend/landing estão em `services/api` e `apps/web`.
- A implementação administrativa lê `CACTOS_ADMIN_TOTP_SECRET`, um fator global; a suíte atual testa rate limiting, não enrollment MFA individual.
- Configuração principal mantém bundle ID `dev.workflowide.desktop`; a compilação QA usou `dev.cactoside.qa` e diretórios temporários dedicados.

## Alterações realizadas

- `apps/desktop/src-tauri/src/lib.rs`: ajuste local, restrito a build debug com `CACTOS_QA_DATA_STORE`, para configurar identificador independente do WKWebView store. Não altera o identificador nem configuração de release.
- `reports/qa/RELATORIO_QA_COMPLETO_CACTOS_IDE.md`: aditivo com evidências e resultados desta rodada.
- `reports/qa/CHECKLIST_FUNCIONAL_CACTOS_IDE.md`: aditivo de status por área.
- `reports/qa/MATRIZ_TESTES_CACTOS_IDE.md`: casos QA e limitações.
- `reports/qa/RELATORIO_CORRECOES_CACTOS_IDE.md`: este relatório.
- `/tmp/cactos-qa/tauri.qa.conf.json` e artefatos QA: temporários, fora do repositório. O bundle e o banco QA não são instaladores de produção.

Não foi alterado código de autenticação/MFA: o desenho seguro exige fatores por conta cifrados com chave de gestão externa ao banco, enrollment com verificação, códigos de recuperação com hash, revogação autenticada, migração gradual e política explícita para admins existentes. Fazer mudança parcial poderia abrir bypass ou bloquear administradores.

## Testes e resultados

| Verificação | Resultado |
|---|---|
| Build Tauri QA debug (`tauri build --debug --bundles app --config /tmp/cactos-qa/tauri.qa.conf.json`) | PASSOU; bundle criado em `/tmp/cactos-qa/rust-target/debug/bundle/macos/Cactos IDE QA.app` |
| Identidade do bundle QA | PASSOU; `Cactos IDE QA`, `dev.cactoside.qa` |
| Inicialização do processo QA e SQLite separado | PASSOU parcialmente; processo vivo e banco/WAL em `/tmp/cactos-qa/app-data` |
| Janela visual QA | FALHOU/BLOQUEADO; zero janelas no System Events, `cgWindowNotFound` no controle gráfico |
| `pnpm --filter @cactos-ide/desktop lint` | PASSOU |
| `pnpm --filter @cactos-ide/desktop test` | PASSOU: 32/32 |
| `pnpm --filter @cactos-ide/desktop build` | PASSOU; alerta de chunk principal ~1.12 MB |
| `pnpm web:build` | PASSOU |
| `pnpm api:check` | PASSOU |
| `pnpm api:test` | PASSOU: 20/20 |
| `pnpm audit --prod` | PASSOU; nenhuma vulnerabilidade conhecida reportada |
| `cargo fmt --check --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASSOU |
| `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASSOU |
| `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets --all-features -- -D warnings` | PASSOU |
| `CARGO_TARGET_DIR=/tmp/cactos-qa/rust-target cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml` | PASSOU: 56/56 |
| `git diff --check` | PASSOU |
| `codesign --verify --deep --strict` no bundle QA | FALHOU; bundle debug ad hoc não é assinatura válida para distribuição |

Os comandos Rust foram inicialmente tentados na raiz sem `Cargo.toml` e falharam por diretório incorreto; foram repetidos apontando ao manifest correto e passaram. Build web/desktop produziu advertências não fatais do Rollup sobre chunk e comentários PURE.

## Funcionalidades

- **Validado por suíte automatizada:** contratos e componentes cobertos pelos 32 testes desktop, 20 API e 56 Rust. Isso inclui testes unitários/DOM e parsing, não E2E nativo.
- **Parcial:** isolamento do perfil QA. Bundle ID e banco verificados em diretório temporário; a janela não abriu, então cache, preferências e interação com WebView não foram confirmados visualmente.
- **Com defeito:** MFA individual de administradores; permanece fator global de ambiente.
- **Com defeito/bloqueado:** assinatura macOS distribuível. Certificado Developer ID, Team ID e credenciais de notarização não estão configurados.
- **Não executado:** fluxos reais Canvas, Terminal/PTy, Chat, editor, projetos, agentes CLI, Git/GitHub remoto, Task Hub conectado, OAuth, SSH, updater instalado e testes visuais/acessibilidade.
- **Não validado em plataforma:** Windows, Linux e macOS Intel.

## Riscos e bloqueios para Alpha

1. A janela QA não materializa; corrigir o motivo de launch/window antes de E2E.
2. MFA compartilhado não satisfaz segurança de console administrativo.
3. Assinatura/notarização macOS não comprovadas; bundle QA falha verificação de código e não deve ser distribuído.
4. OAuth, e-mail, downloads autenticados e RBAC requerem ambiente de homologação e contas sandbox.
5. Atualização assinada depende de chave privada em secret store e endpoint/manifesto de homologação; nenhum teste real de instalação foi feito.
6. Integrações agentes, Task Hub e SSH não foram exercitadas contra serviços externos e não devem ser inferidas dos testes de builders.
7. Bundle JavaScript de produção ~1.12 MB minificado gera alerta de tamanho/performance.

## Próximas ações recomendadas (não executadas)

1. Diagnosticar falha de abertura de janela usando build QA lançada diretamente com log Rust/WebKit e validar no macOS sem processos/bundles ambíguos; manter bundle ID e storage QA isolados.
2. Depois que a janela existir, automatizar jornadas locais não destrutivas com fixture em `/tmp/cactos-qa/CACTOS-QA-TEST`; agentes, Git remoto e SSH seguem desativados até autorização.
3. Especificar e implementar enrollment MFA individual, criptografia/gestão de chave, recuperação, auditoria e migração gradual; validar em banco temporário antes de qualquer rollout.
4. Obter e configurar Developer ID/Team ID/notarização em CI secrets, testar verificação num artefato de homologação; não publicar.
5. Disponibilizar homologação isolada para OAuth/e-mail, APIs de tarefas e updater com artefatos assinados de teste.
6. Rodar workflow de build/teste Windows e Linux e documentar limitações; testar macOS Intel em runner ou hardware correspondente.

**Conclusão:** a base automatizada está verde nesta máquina, mas a aplicação ainda não foi validada como produto desktop interativo. Não declarar Alpha pronto para usuários externos até resolver janela QA, MFA individual e cadeia de assinatura, e executar jornadas essenciais reais.

## Aditivo de correções e testes interativos — 25/10/2026

### Causa do bloqueio visual

A build QA atual cria e mostra janela Tauri quando a sessão gráfica está disponível: título `Cactos IDE QA`, bundle ID `dev.cactoside.qa`, conteúdo `tauri://localhost`. O relato anterior da tela de bloqueio coincide com a ausência de janela enumerável, então o problema original foi provavelmente a sessão bloqueada/indisponível para automação, e não falha de criação Tauri. Não foi possível identificar, retrospectivamente, a quem pertencia a superfície 137×149 px; não a atribuir ao app sem evidência.

### Correções locais

- `apps/desktop/src/components/EditorPane.tsx`: trocado carregamento Monaco via CDN por imports ESM locais e workers Vite locais; remove dependência do loader externo incompatível com `script-src 'self'`.
- `apps/desktop/package.json` e `pnpm-lock.yaml`: Monaco declarado como dependência direta para permitir empacotamento local.
- `apps/desktop/src-tauri/src/lib.rs`, `apps/desktop/src/App.tsx`, `apps/desktop/src/lib/runtime.ts`, `apps/desktop/src/components/FileExplorer.tsx`: correção anterior nesta sequência para criação segura de projeto/arquivo e mensagem de erro no modal de projeto.

### Evidências executadas

- Build frontend `pnpm --filter @cactos-ide/desktop build`: PASSOU; Monaco e workers locais gerados. Avisos de bundle grande e anotações PURE permanecem.
- Bundle QA `tauri build --debug --bundles app --config /tmp/cactos-qa/tauri.qa.conf.json`: PASSOU; app 76,60 MiB; sem mudar a instalação pessoal.
- Abertura pela ferramenta de automação: PASSOU; árvore da janela principal e frontend visíveis.
- Edição/salvamento real de TSX e confirmação do conteúdo no disco: PASSOU.
- `pwd` em terminal PTY real: PASSOU; cwd corresponde ao projeto QA com caminho contendo espaço e `#`.
- Workflow persistente após reinício: PASSOU; validado pela UI e leitura do SQLite isolado; não executado.
- Chat UI/histórico, Settings e estados de erro do updater: PASSOU parcialmente, sem chamadas externas.
- Colisão ao tentar criar novamente arquivo com o mesmo nome: UI exibiu erro e não sobrescreveu arquivo.

### Pendências e riscos restantes

- Não foi feito fluxo completo de criar workflow com múltiplos nós/conexões ou executá-lo; agente real permanece sem execução.
- Importar/exportar arquivos, múltiplas abas em larga escala, troca de tema persistida e recuperação pós-crash não foram testados.
- Git/GitHub remoto, SSH, Task Hub integrado, OAuth, atualização assinada e instaladores não testados; sem deploy/push/release/migração remota.
- Painel Workflows apresenta overflow horizontal na janela capturada; plataforma reportada como `MacIntel` embora o host seja Apple Silicon.
- MFA individual foi implementado localmente nesta rodada; a migração ainda não foi aplicada em nenhum ambiente real. Assinatura/notarização de distribuição seguem bloqueadas por falta de identidade/certificados Apple.

Regressão após a correção: lint desktop e build desktop PASSARAM; 32 testes frontend PASSARAM; 56 testes Rust PASSARAM; Cargo fmt/check/Clippy e `git diff --check` PASSARAM. O build informa advertências não fatais sobre chunk de JavaScript grande e comentários PURE removidos pelo Rollup.

## Aditivo — MFA individual de administradores (25/10/2026)

O segredo TOTP global foi removido do caminho de autorização. Foram adicionados enrollment individual com senha revalidada, TOTP por usuário cifrado AES-256-GCM (AAD vinculada ao ID do usuário), confirmação antes de ativar, dez códigos de recuperação aleatórios com hash e uso único, proteção contra replay de counter, limite de tentativas por usuário/origem, elevação de sessão por cinco minutos, trilha de auditoria, desativação com senha + fator atual apenas quando a política não torna MFA obrigatório, e bloqueio da desativação sob política obrigatória. O console ganhou fluxo de inscrição e apresentação única dos códigos de recuperação; o segredo em resposta usa `Cache-Control: no-store`.

Migração aditiva preparada em `services/api/migrations/001_admin_mfa_individual.sql`. A API **não a aplica no startup**: rotas administrativas falham fechado com `admin_mfa_migration_required` até operação manual. Sem `CACTOS_ADMIN_MFA_ENCRYPTION_KEY` válida, falha fechado com `admin_mfa_key_unavailable`. A antiga variável global é ignorada. Não houve migração em produção; o fixture de cada teste aplicou o SQL somente em SQLite temporário.

Evidência: `pnpm api:test` PASSOU (21/21), incluindo dois administradores com fatores diferentes, senha incorreta negada, TOTP inválido, cifra sem texto puro, bloqueio de rotas até enrollment, recuperação de uso único, replay/reuso negado, rate limit, política de não desativar MFA obrigatório, segredo global legado ignorado e ausência de migração automática. `pnpm api:check`, `pnpm web:build` e `git diff --check` PASSARAM. O fluxo de console ainda não foi percorrido visualmente: a tentativa de abrir Brave isolado não expôs uma janela controlável à automação. Nenhuma credencial real foi usada.

Para um ambiente real ainda são necessários: aplicar a migração após backup em homologação; guardar chave independente de 32 bytes em secret manager; cadastrar administradores um a um; validar enrollment, recovery e revogação em navegador controlado; e planejar rotação/re-cifragem da chave. A configuração da chave e a migração **não foram aplicadas** em produção.

## Aditivo — metadados nativos e overflow do painel Workflows (25/10/2026)

- O rótulo de plataforma não usa mais `navigator.platform` no desktop (que pode reportar `MacIntel` em Macs Apple Silicon). O comando Tauri `platform_info` fornece SO e arquitetura do binário; Atualizações apresenta rótulos separados para macOS Apple Silicon/Intel e Windows/Linux. Eventos consentidos de telemetria também deixam de rotular `navigator.platform` como arquitetura e usam esses metadados nativos; em browser sem Tauri a arquitetura permanece `unknown`.
- O painel Workflows recebe regras de largura mínima/máxima, quebra de conteúdo longo e contenção de overflow horizontal; o contêiner do painel oculta rolagem horizontal acidental sem mudar os dados ou a lógica de execução.
- O AuthGate agora é fail-closed em `MODE=production`: o binário distribuído sempre exige identidade Cactos, mesmo se `VITE_REQUIRE_CACTOS_AUTH` estiver ausente ou definido incorretamente como `false`. Development/QA continuam optando explicitamente pelo comportamento local via modo/flag. O workflow de release também falha se a variável de autenticação ou a URL da API estiver ausente/incorreta.
- Validação local: Vitest desktop 33/33; ESLint desktop; build desktop; `cargo fmt --check`; `cargo check`; `cargo test` (57); Clippy com `--all-targets --all-features -- -D warnings`; `git diff --check` — todos passaram. Build Vite mantém avisos não fatais do Zod e do chunk principal grande.
- Correção adicional de autenticação fail-closed: Vitest desktop 35/35, ESLint, build desktop, Prettier nos arquivos novos/selecionados, validação de formatação do workflow de release e `git diff --check` passaram. O build de produção foi compilado sem API URL e a política agora mantém a autenticação obrigatória; não houve login visual de homologação.
- Regressão landing/API: `pnpm api:test` (21/21), `pnpm api:check`, `pnpm web:build` e `pnpm audit --prod` passaram; zero vulnerabilidades conhecidas. A compilação não equivale a E2E OAuth/console e nenhuma conta real foi usada.
- Limitação: a sessão gráfica voltou a apresentar `CGSSessionScreenIsLocked=1`. Por isso, estas mudanças não foram carregadas na janela QA nem conferidas visualmente nesta rodada; os estilos foram compilados, mas o overflow precisa de confirmação após desbloqueio local. Nenhum bundle/release foi publicado e a instalação pessoal não foi alterada.

## Aditivo — reconciliação do estado da janela QA (25/10/2026)

Uma nova inspeção corrige a leitura anterior de “janela não apareceu”: embora AppleScript/CUA não a exponham, `CGWindowListCopyWindowInfo` lista uma janela real do PID QA, título `Cactos IDE QA`, bounds 1249×859, layer 0/alpha 1. O processo está na sessão gráfica `gui/501` e System Events reporta `visible/frontmost=true`, mas `count windows=0`. A captura [`/tmp/cactos-qa-window.JLzsTJ/screen.png`](/tmp/cactos-qa-window.JLzsTJ/screen.png) mostra a tela de bloqueio, que impede a interação sem contornar segurança. WebKit helper processes estão ativos, mas frontend React renderizado permanece não validado. Nenhum defeito de configuração/criação Tauri foi comprovado; não alterei lifecycle nem reiniciei a aplicação. O próximo passo é desbloqueio manual local e nova inspeção visual.

## Aditivo — Git local com nomes contendo espaços — 26/10/2026

### Defeitos reproduzidos e correções

- `git status --porcelain=v1` era interpretado linha a linha. Para nomes com espaços, o Git envolve o caminho em aspas C; a IDE enviava as aspas como parte do caminho e `git add --` falhava. O status local e remoto agora usa o formato NUL (`-z`), que preserva caminhos literalmente; os parsers tratam status de rename/copy e o cabeçalho de branch em repositórios sem commits.
- Em repositório recém-inicializado, `git restore --staged` falhava sem `HEAD`. O unstage agora usa `git rm --cached --` apenas nesse estado, mantendo o arquivo de trabalho intacto; com `HEAD`, continua usando `git restore --staged`.
- O painel Git agora apresenta erros textuais serializados pelo Tauri em vez de ocultá-los atrás de mensagens genéricas.

### Evidência funcional na interface

Uma segunda build QA isolada foi aberta com ID `dev.cactoside.qagitfix` e dados em `/tmp/cactos-qa/git-fix/`. A autenticação foi desabilitada somente nesse artefato descartável de teste; a política do build distribuível não foi alterada. Na janela real, criei o projeto `CACTOS-QA-GIT` num caminho com espaços, criei/editei/salvei `QA Pause Test.md`, inicializei Git local e validei pela interface:

1. O arquivo apareceu como `?? QA Pause Test.md` sem aspas artificiais.
2. **Adicionar ao stage** passou; a UI mostrou `A QA Pause Test.md` e o diff staged.
3. **Remover do stage** passou após a correção do caso sem `HEAD`; o arquivo voltou a `?? QA Pause Test.md` e permaneceu no disco.

Não houve commit, push, acesso remoto ou alteração da instalação pessoal. O projeto/arquivo QA foram preservados no diretório temporário; seu estado final intencional é arquivo presente e não staged.

### Testes de regressão desta rodada

- Teste Rust temporário do Git cobre stage com caminho contendo espaços e unstage antes/depois do primeiro commit, verificando que o arquivo não é removido. Testes dos parsers local/remoto cobrem espaços, renames NUL e branch de repositório sem commits.
- Teste frontend de `GitPanel` cobre exibição da mensagem textual de erro Tauri.
- Vitest desktop: 50 testes passaram (19 arquivos); ESLint e build desktop passaram. `cargo fmt --check`, `cargo check`, `cargo test` (68 testes) e Clippy (`--all-targets --all-features -- -D warnings`) passaram. `git diff --check` também passou.
- O build Vite inclui Monaco local e workers; permanecem avisos não fatais de comentários `PURE` do Zod e do bundle principal acima do limite configurado.

### Limites

A UI GitHub indicou estado de conta local detectado pelo app, mas não interagi com GitHub nem usei credenciais. Fetch/pull/push/PR, repositórios remotos SSH e operações externas seguem não testados. A build QA com auth desabilitado é exclusivamente de desenvolvimento e não deve ser distribuída.

### Regressão da API e dependências — 26/10/2026

- `pnpm --filter @cactos-ide/api check`: passou.
- `pnpm --filter @cactos-ide/api test`: passou, 59/59. A suíte inclui MFA individual, política fail-closed, grant de download, manifesto do updater, OAuth/PKCE, ações seguras de GitHub/Trello/Notion/Jira e tratamento de rate limit; testes com transporte controlado não equivalem a chamadas reais aos provedores.
- `pnpm audit --prod`: nenhuma vulnerabilidade conhecida reportada.
- Não foram usadas contas/credenciais externas; OAuth, sincronização real do Task Hub e downloads/update publicados permanecem sem validação de integração.

### Jornada visual na build QA isolada — 26/10/2026

Na janela `Cactos IDE Git QA` (`dev.cactoside.qagitfix`, dados sob `/tmp/cactos-qa/git-fix/`), com projeto descartável `CACTOS-QA-GIT`:

- A árvore de acessibilidade confirmou WebView `tauri://localhost` e navegação para Canvas, Terminal e Chat; Configurações abriu e expôs as seções existentes.
- No Terminal, executei `pwd`; a captura da janela mostrou `/private/tmp/cactos-qa/git-fix/CACTOS QA - Git Project`, confirmando saída do PTY e diretório inicial do projeto.
- O Chat detectou e apresentou Codex CLI `0.156.1`, Claude Code `2.1.310` e Gemini CLI `0.65.0`. Isso comprova detecção/apresentação nesta máquina, não autenticação ou execução funcional dos agentes; nenhum agente foi iniciado.
- Não enviei mensagens ao Chat, não conectei serviços, não alterei preferências e não fiz operação Git remota.

Esta é uma jornada visual parcial em uma build QA; não valida reabertura após reinício, persistência geral, OAuth, Canvas multiagente, SSH, Task Hub remoto ou distribuição assinada. A captura foi observada pela automação e não foi gravada como arquivo de evidência nesta rodada.

### Detecção de ambiente — correção e reteste na build QA isolada — 26/10/2026

Reproduzi dois defeitos sequenciais no fluxo real de `Configurações > Ambiente & Ferramentas > Detectar novamente`:

1. A resposta nativa serializava capacidades como `capabilitiesJson` (JSON em texto), enquanto o contrato do frontend exige `capabilities` como lista. A validação Zod rejeitava o retorno. O runtime agora normaliza esse campo para itens e stacks antes de validar o snapshot; erros textuais vindos do Tauri também são exibidos sem cair em mensagem genérica.
2. Após corrigir o contrato, a persistência/leitura nativa falhava porque SQLx não reconhecia `NULLIF(project_path, '')` como a coluna opcional `project_path`. O SELECT agora define explicitamente `AS project_path`.

Arquivos envolvidos nesta correção: `apps/desktop/src/lib/runtime.ts`, `apps/desktop/src/components/SettingsDialog.tsx`, `apps/desktop/src/lib/runtime-environment.test.ts` (novo) e `apps/desktop/src-tauri/src/lib.rs`.

Validação reproduzível: bundle independente `dev.cactoside.envqafix`, com app data/cache/config/logs em `/tmp/cactos-qa/env-fix/`, recompilado após a correção Rust e aberto em janela visível. Na interface real, `Configurações > Ambiente & Ferramentas` concluiu a detecção sem erro e apresentou `macos · arm64`, shell `/bin/zsh` e `33 ferramentas encontradas`; a lista exibiu capacidades reais de edição por sintaxe. A captura foi inspecionada pela automação visual nesta sessão, mas não foi gravada em arquivo. A instalação pessoal não foi aberta nem alterada. O SQLite consultado era exclusivamente o banco QA; registros de detecções anteriores nesse banco não foram tratados como evidência da nova execução.

Regressão: teste direcionado de runtime 2/2; suíte desktop 52/52; lint desktop e build desktop passaram; teste SQLite Rust direcionado passou; suíte Rust 69/69; `cargo fmt --check`, `cargo check` e Clippy com `-D warnings` passaram. O build continua emitindo avisos não fatais de bundle grande/anotações PURE. Não foram iniciados agentes ou chamadas externas.

Status: detecção local de ferramentas nesta máquina **CORRIGIDA E VALIDADA**. A detecção remota SSH, validação em Windows/Linux, autenticação/execução de agentes e validação da persistência após reinício continuam não validadas.

### Projeto, arquivo/editor e PTY na build QA — 26/10/2026

Na janela visível `dev.cactoside.envqafix`, criei `CACTOS-QA-TEST` no diretório exclusivo `/tmp/cactos-qa/env-fix/projects/CACTOS-QA-TEST/Workspace`. O primeiro destino proposto já existia e foi recusado pela IDE com mensagem de proteção contra sobrescrita; mantive essa pasta e usei uma nova subpasta não existente, onde o cadastro foi concluído. A árvore do projeto exibiu o workspace `Principal` e o Explorador abriu o diretório vazio.

Pelo Explorador, criei `qa-notes.md`, editei-o no editor central e salvei. A UI mudou de `Alterado` para `Salvo`; leitura independente do arquivo no disco confirmou o conteúdo `# CACTOS QA` e `Persistência verificada pela sessão desktop.` com SHA-256 `fd8e3b8c526305a8cbe675b2879fcd8c14ed032bf42e83339e83a82dde548020`. A tela do Terminal mostrou o caminho do projeto e a saída real do comando seguro `pwd`, correspondente ao diretório acima. O shell QA ocioso foi encerrado pela própria interface.

Consulta somente leitura ao SQLite QA confirmou o registro do projeto e caminho `/private/tmp/cactos-qa/env-fix/projects/CACTOS-QA-TEST/Workspace`. Nenhuma pasta ou arquivo preexistente foi removido. Isso valida criação/cadastro, recusa de caminho existente, criação/edição/salvamento de arquivo e execução de comando PTY nesta sessão. Inicialmente, ainda não validava reinício, importação/exportação, múltiplas abas, LSP, Chat ou execução de agentes.

### Persistência após reinício do processo QA — 26/10/2026

Encerrei o shell QA ocioso pela UI e escolhi `Quit Cactos IDE Environment QA` no menu nativo da aplicação. A inspeção de processos mostrou um novo PID `93001`, iniciado às 09:21:53, para o executável dentro de `Cactos IDE Environment QA.app`; a janela reaberta voltou a expor `CACTOS-QA-TEST` e a aba `qa-notes.md`. O editor carregou do disco o mesmo conteúdo salvo e mostrou estado `Salvo`; o SQLite QA continuou registrando o mesmo caminho do projeto. Isso valida persistência desse projeto e arquivo após reinício nesta build/macOS, mas não uma restauração de sessões PTY: o shell foi encerrado antes do quit e processos PTY não são retomados.

O onboarding reapareceu na etapa 1 após reiniciar, mas havia sido usado apenas `Continuar depois`, não concluído. Isso é compatível com o fluxo retomável; não aceitei termos nem marquei a conclusão legal durante QA. O comportamento de conclusão após aceite válido permanece não testado.

### Canvas/Workflows: persistência de etapas e dependência — 26/10/2026

No projeto QA, criei/abri o fluxo `QA Canvas Persist 2026-10-26` em modo Manual (máximo de 2 tentativas), acrescentei duas etapas pendentes `Revisão QA sem despacho` para Codex/revisor e usei **Depender da anterior**. O banco isolado confirma uma aresta direcionada da primeira etapa para a segunda e zero registros em `workflow_runs`; a UI indicou `0/2 concluídas` e nenhuma execução iniciada. O botão Atualizar workflows foi acionado e a tela permaneceu consistente. Nenhum CLI/agente foi lançado. O duplicado de título é intencionalmente mantido no diretório descartável e não deve ser confundido com validação de ordenação por nome.

Isso comprova persistência local de definição, duas etapas, dependência e estado draft/manual, mas **não** comprova execução, aprovação manual durante execução, retry, pausa/cancelamento ou passagem de artefatos reais entre agentes.

### Chat: disponibilidade local e controles sem chamada ao agente — 26/10/2026

Na mesma janela QA, o Chat estabilizou após a detecção assíncrona e exibiu toggles com caminho/versão reais nesta máquina: Codex CLI `0.156.1`, Claude Code `2.1.310` e Gemini CLI `0.65.0`. O composer permaneceu vazio e **Enviar** desabilitado, sem sessão iniciada. Abri Histórico de conversas, que informou corretamente não haver conversas neste projeto, e acionei Nova conversa; o popover fechou sem gerar conteúdo ou chamar CLI. A árvore de acessibilidade expôs seleção de agente, permissões somente leitura, anexar arquivo, configurações avançadas e gravar mensagem. A captura visual confirmou o estado vazio e os três agentes detectados; não foi arquivada como screenshot.

Resultado: controles/UI e detecção local no Chat **PASSARAM** nesta build; histórico vazio e nova conversa foram verificados. Resposta real, streaming, cancelamento, persistência de conversa e autenticação de agentes permanecem **NÃO EXECUTADOS**, pois não iniciei CLIs nem enviei instruções.

### PTY sobrevive à alternância Canvas/Chat/Terminal — 26/10/2026

Na sessão PTY local vinculada ao projeto QA, executei `sleep 30`, alternei Terminal → Chat → Canvas → Terminal e observei a mesma aba `Terminal 1`, mesmo cwd do projeto e comando ainda sem prompt de retorno. A captura visual mostrava o processo aguardando; em seguida Ctrl+C no PTY devolveu o prompt do mesmo shell. O processo foi interrompido e não ficou em execução. Resultado: troca de modo sem desmontar/interromper essa sessão **PASSOU** nesta build/macOS. Isso não valida restauração de processo depois de fechar a IDE, PTY remoto SSH, múltiplas sessões simultâneas ou resize sob carga.

### Endurecimento de argumentos do cliente SSH — 26/10/2026

Na revisão do caminho de execução local SSH, encontrei ausência do terminador de opções antes do argumento `usuario@host`. Embora os campos fossem passados como argumentos separados (sem interpolação em shell local), um destino iniciado por hífen poderia ser interpretado pelo OpenSSH como opção. `ssh_base_args` agora inclui `--` antes do destino, cobrindo os usos de terminal, comandos remotos e subprocessos. O OpenSSH instalado foi validado localmente com `ssh -G -- localhost` (somente resolução da configuração; nenhuma conexão de rede). Foi adicionado teste unitário com username começando por `-oProxyCommand=payload`, verificando que o destino fica depois do terminador.

Testes: `cargo test argumentos_ssh_terminam_opcoes_antes_do_destino` e `cargo test terminal_ssh_forca_pty_sem_herdar_modo_nao_interativo` passaram; `cargo check` e `cargo clippy --all-targets --all-features -- -D warnings` passaram. `cargo fmt --check` ainda falha por três regiões preexistentes sem formatação em `lib.rs` (em trechos de criação de projeto e Git worktree, fora deste patch); não rodei `cargo fmt` para evitar reformatar alterações preexistentes alheias à correção. `git diff --check` será verificado após o patch. Conexão a VPS segue não testada, sem host/credencial autorizados.

### Persistência de workflow sem execução de agente — 26/10/2026

No painel Workflows da mesma build QA, criei `QA Persist 20261026` em modo manual e adicionei uma etapa pendente do Codex com prompt explicitamente marcado para não executar. A interface mostrou `0/1 concluídas`, etapa `codex · pendente · 0 tentativa(s)` e botão para iniciar. Uma consulta SQLite somente leitura ao banco exclusivo de QA (`/tmp/cactos-qa/git-fix/app-data/workflow-ide.sqlite3`) confirmou `mode=manual`, `status=draft`, etapa `Etapa QA descartável`, `provider=codex`, `role=revisor`, `status=pending`. Nenhuma execução, processo de agente, edição de projeto ou conexão externa foi iniciada. Isso valida gravação local de definição/etapa, não retomada após reinício nem execução/orquestração multiagente.

### Proteção de caminhos SSH contra symlinks preexistentes — 26/10/2026

Ao revisar o acesso a arquivos em projetos remotos, identifiquei que a validação lexical bloqueava `..`, mas não detectava um symlink já existente dentro da raiz remota selecionada. Adicionei uma guarda POSIX executada no host remoto antes de listar diretórios, ler, criar ou gravar arquivos (inclusive gravações por agente autorizadas). A guarda resolve a raiz com `pwd -P`, percorre os componentes relativos e recusa symlink com código 73. Ela não faz conexão de rede nem lê conteúdo remoto durante os testes.

Evidência: `cargo test guarda_caminhos_remotos_contra_symlink_e_preserva_caminhos_com_espacos` passou. O teste usa somente diretórios temporários locais com espaços/apóstrofo, confirma caminho regular permitido, expansão de glob preservada depois da guarda, bloqueio de symlink e rejeição de `../`. `cargo check` e `cargo clippy --all-targets --all-features -- -D warnings` passaram; `git diff --check` passou antes deste registro e será repetido. Não foi testado contra VPS/SSH real.

Limitação: a guarda de shell impede symlinks preexistentes, mas não elimina condição TOCTOU caso outro processo no host remoto altere os componentes entre a verificação e a operação. Eliminar essa corrida requer um helper remoto robusto que abra cada componente com semântica `O_NOFOLLOW`/`openat`, ou mecanismo equivalente disponível no host; isso permanece pendente. Portanto, a mitigação atual reduz traversal estático, mas não deve ser descrita como isolamento remoto inviolável.

### Janela desktop QA e isolamento do WebKit — 26/10/2026

Diagnóstico da janela: `CGWindowList` e AppleScript encontraram a janela `main` do processo QA com dimensões normais. Ela estava em `(55, -1012)`, dentro do segundo monitor reportado pelo Tauri (`(-535, -1080, 2560×1080)`), enquanto a captura/automação consultava o monitor primário (`(0, 0, 2940×1912)`). Portanto, `cgWindowNotFound` não significava que o Tauri deixou de criar a janela. No processo QA, os eventos `webview page finished`, `react-mounted`, `runtime-ready` e `startup-ready` confirmaram carregamento/renderização do frontend. A captura temporária `/tmp/cactos-qa/isolated-qa/window.png` mostra a tela inicial QA vazia.

Foi adicionada recuperação de posição no startup somente quando a janela não tem área acessível suficiente em nenhum monitor, além de logs de geometria do `main` e inclusão do alvo `cactos::boot` no filtro de logs (antes os diagnósticos eram filtrados). A posição normal em qualquer monitor conectado é preservada.

Durante a preparação QA foi reproduzido um problema de isolamento: builds QA diferentes usavam o mesmo identificador fixo do `WKWebsiteDataStore`, permitindo reaproveitar estado local do WebKit apesar de diretórios de dados distintos. O identificador agora é derivado de forma estável do bundle ID QA; um teste garante estabilidade para o mesmo bundle e separação entre bundles distintos. Uma instância nova (`dev.cactoside.isolatedqa`) abriu na tela inicial sem projetos recentes e com SQLite em `/tmp/cactos-qa/isolated-qa/data/workflow-ide.sqlite3`. A instância QA foi encerrada; não houve edição de projeto real, execução de agente, uso de GitHub, operação remota ou alteração da instalação pessoal.

Validação desta alteração: `cargo fmt --check`, os testes direcionados de geometria da janela e isolamento do WebKit, `cargo check`, `cargo clippy --all-targets --all-features -- -D warnings` e `git diff --check` passaram. Os 97 testes Rust completos haviam passado imediatamente antes da inclusão do teste do identificador; após essa inclusão foram executados os dois testes direcionados, não a suíte completa novamente. A janela QA e a tela inicial foram inspecionadas por captura de janela real.

Limite: a automação disponível não registrou o executável `tauri dev` como app controlável para interação confiável; uma tentativa de foco/click deslocou a janela para o segundo monitor. Por isso, navegação/Terminal/editor/Canvas/Chat não foram validados nesta rodada. O onboarding também detectou metadados de Git/GitHub CLI do host; não foi avançado. Esses itens permanecem não executados, e o screenshot isolado não deve ser confundido com aprovação E2E.

### Retomada QA: bloqueio por contaminação de dados — 26/10/2026

Na retomada, a janela QA2 estava visível, mas o screenshot mostrava apenas o fundo do WebView. O servidor Vite anterior já não estava ativo; iniciá-lo novamente restaurou o carregamento da interface. Durante essa inspeção, a UI listou um projeto local alheio ao fixture QA. Não abri, naveguei, editei nem executei comandos nesse projeto; a instância foi encerrada.

Para eliminar dúvida de cache de build, compilei e iniciei uma nova instância Tauri com bundle `dev.cactoside.isolatedqa3`, configuração temporária `/tmp/cactos-qa/isolated-qa3.conf.json` e diretórios exclusivos em `/tmp/cactos-qa/isolated-qa3/`. O log nativo confirmou que o SQLite foi criado no diretório QA esperado e `react-mounted`, `runtime-ready` e `startup-ready` foram emitidos. Mesmo assim, a janela apresentou novamente um projeto fora do fixture. Uma consulta agregada e somente leitura ao SQLite QA confirmou um registro cujo caminho não pertence ao fixture; os valores do registro não foram copiados para o relatório. Fechei a janela e interrompi o processo. O banco QA foi preservado, sem limpeza ou exclusão.

Conclusão: **isolamento funcional não comprovado e contaminado**, apesar de diretório SQLite separado. A execução visual e todos os testes funcionais adicionais estão suspensos para proteger dados locais. A causa exata de o registro ter chegado ao banco QA ainda não foi determinada; a divergência não pode ser atribuída somente ao WebKit sem rastrear a origem da chamada que cadastrou o projeto. Antes de retomar: auditar o fluxo de bootstrap/importação/restauração e chamadas de `add_existing_project`, registrar origem/identificador da invocação sem logar caminhos ou conteúdo, e criar uma configuração QA que inicie com armazenamento WebKit realmente independente. Revalidar em um diretório novo por meio de contagens agregadas (nenhum projeto externo) antes de abrir qualquer projeto no explorador. Não reutilizar os bancos QA2/QA3 para novo teste.

Resultado desta retomada: janela e frontend **PASSARAM** em carregamento; isolamento de dados **FALHOU**; exploração de projetos, editor, PTY, Canvas, Chat, configurações e persistência **NÃO EXECUTADOS** por bloqueio de privacidade. Nenhum agente, Git remoto, OAuth, SSH ou serviço externo foi utilizado.

### Retomada QA4: isolamento explícito e jornada funcional local — 26/10/2026

Preparei uma nova execução efêmera `dev.cactoside.isolatedqa4`, com configuração, diretórios de dados/cache/logs e SQLite exclusivos sob `/tmp/cactos-qa/isolated-qa4/`; nenhum segredo ou dado da instalação pessoal foi copiado. O projeto foi compilado/iniciado em modo Tauri dev. Os logs de inicialização registraram criação da janela `main` com geometria configurada, `page started`, `page finished`, `html-parsed`, `react-mounted`, `runtime-ready` e `startup-ready`. A janela foi controlável pela automação. Um seletor nativo de pasta inicialmente mostrou um local recente do host; cancelei imediatamente, naveguei por caminho para o diretório de fixture QA e só então criei/abri o projeto descartável. Não registrei nem acessei aquele local recente.

Como reforço específico para QA, `lib.rs` agora reconhece a variável de compilação `CACTOS_QA_PROJECT_ROOT`: quando definida, a listagem de projetos exclui raízes fora do fixture e as operações de criação/registro rejeitam caminhos fora dele, inclusive escape por symlink após canonicalização. Builds normais sem essa variável mantêm o comportamento existente. A consulta agregada, em modo somente leitura, ao SQLite QA confirmou: 1 projeto, 1 dentro da raiz fixture, 0 fora; 1 workflow, 1 nó e 0 execuções. Os testes Rust `qa_path_scope` passaram (2/2). `cargo check` e Clippy com `-D warnings` passaram; `git diff --check` e `cargo fmt --check` passaram nesta retomada. A instalação pessoal e bancos não QA não foram acessados.

Jornada real observada nesta sessão: criei `CACTOS-QA-TEST`; no Explorador criei `qa-note.md`, editei no Monaco, salvei e reabri. A UI mostrou estado Salvo; leitura independente confirmou conteúdo e SHA-256 `045604b36cd69745529a3fcbaf7a06553ecdacd10e24595d96f537644a5e451b`. No PTY local executei `pwd` e `git --version`, com saída real. Um `sleep 30` permaneceu na mesma sessão ao alternar Terminal → Chat → Canvas → Terminal; Ctrl+C retornou ao prompt. No Canvas acrescentei uma nota e, em Workflows, persisti um workflow Manual com uma etapa Codex/revisor pendente; o banco indica zero execuções. Nenhum agente foi iniciado. No Chat foram examinados seleção/estado vazio/histórico, sem enviar prompt. Acesso ao seletor nativo confirma apenas navegação para a raiz fixture; importação/exportação não foi testada.

**Defeito visual reproduzido:** ao abrir Configurações pela sidebar a tela exibiu brevemente “Carregando configurações…” e depois o conteúdo do WebView ficou escuro/vazio; a árvore de acessibilidade não voltou a expor conteúdo. Reloads comuns não recuperaram a tela. A captura da janela QA não ficou disponível pela API de screenshots nesta execução, logo o relato visual vem da observação direta/árvore de acessibilidade, não de arquivo de screenshot. Não há erro fatal correspondente nos logs nativos de startup, portanto a causa não está comprovada. A suíte de componente de Configurações passa, indicando divergência entre teste DOM e comportamento integrado/runtime; nenhuma correção especulativa foi aplicada.

Validação automatizada desktop: a execução do comando de teste, por argumento posicional que o script encaminhou ao Vitest, acabou rodando a suíte desktop inteira: **52 arquivos e 249 testes passaram**. Houve avisos React `act(...)` em testes assíncronos e aviso de `HTMLCanvasElement.getContext()` não implementado no ambiente de teste; não foram falhas. Os dois testes de isolamento de caminho QA passaram. Esta evidência não equivale a E2E integral.

**Status resumido:** projeto QA, Monaco/arquivo, PTY local, alternância de modos e persistência local do workflow **PASSARAM** nos limites descritos; janela/frontend **PASSARAM** no carregamento inicial; Configurações **COM DEFEITO visual reproduzido, causa não determinada**; importação/exportação, reinício QA4, navegação detalhada do editor, comandos interativos além do Ctrl+C, OAuth, Task Hub remoto, SSH, updater, assinatura/distribuição e integração real de agentes **NÃO EXECUTADOS/BLOQUEADOS**. Próxima ação de baixo risco: obter console JS/WebKit da instância de desenvolvimento ou adicionar instrumentação sanitizada de erro frontend em build QA e reproduzir Configurações antes de corrigir. Não foi feito deploy, push ou publicação.

### Esclarecimento do incidente visual de Configurações QA4 — 26/10/2026

Depois do registro acima, inspecionei a própria WKWebView pelo Web Inspector (atalho nativo `⌘⌥I`). A evidência do DOM mostrou `<div id="root"></div>` e a aba Console reportou `Importing a module script failed`, `Failed to load resource: Could not connect to the server`, além de `[vite] server connection lost`. O log do HMR confirma que a origem era o servidor Vite que havia encerrado, não a implementação de Configurações.

Reiniciei apenas `pnpm dev -- --host 127.0.0.1` na porta local 1420, reutilizando a janela e o mesmo perfil/banco QA; a WebView reconectou, a aplicação remontou e o Chat voltou com o projeto e abas QA persistidos. Configurações então carregou normalmente: a categoria Geral exibiu seus controles e a categoria Atualizações apresentou versão `0.1.0`, preferências e estado honesto `Updater indisponível neste build`. Acionei “Verificar agora”; a UI respondeu `chave_publica_ou_endpoint_ausente_no_build`, sem simular versão disponível. Captura visual e árvores AX foram observadas diretamente nesta sessão.

Conclusão revisada: **não há defeito de renderização de Configurações reproduzido quando a origem Vite está disponível**; o incidente foi causado pelo servidor de desenvolvimento indisponível. O fallback atual da tela não explica a perda do frontend inteiro, mas a falha do dev server produz uma WebView escura com React root vazio; melhorar a recuperação/erro visível para servidor offline continua recomendável, especialmente em QA/dev. Não foi necessário editar código de produção. A limitação estrutural do updater neste build está confirmada pela interface e permanece pendente de endpoint HTTPS e chave pública reais. Nenhum agente, integração externa ou tarefa remota foi executado.

### Revalidação web/API e controles de release — 26/10/2026

- `pnpm web:build`: passou (`tsc` e Vite de produção; bundle web gerado). Isso valida compilação, não navegação visual nem configuração dos serviços externos.
- `pnpm api:test`: a primeira execução no sandbox falhou em 11 testes de integração porque o sistema negou bind de loopback (`listen EPERM`); não era falha de assertiva. Reexecutado com permissão de loopback, **59/59 passaram**, incluindo autenticação/sessões, MFA individual e rate limit, grant/download, endpoint/manifesto updater e contratos de ações/OAuth dos conectores. Trata-se de API local com dados de teste e provedores simulados por transporte de teste, não de OAuth ou sincronização real em contas de terceiros.
- `pnpm release:config:test`: **3/3 passaram**, verificando configuração de assinatura updater, cenário de certificado Windows e fail-closed para thumbprint/timestamp inválidos. Nenhum artefato foi publicado.
- A interface QA em execução comprovou que a verificação de atualização não é fingida: sem chave pública/endpoint, exibe indisponibilidade e o código de configuração faltante.

Nenhum segredo, conta real, banco de produção, VPS ou API externa foi utilizado. Os resultados não comprovam login OAuth ponta a ponta, funcionamento do release pipeline em runners macOS/Windows/Linux, assinatura/notarização ou updater entre versões.

### Fallback para falha de importação lazy das Configurações — 26/10/2026

Embora a causa raiz fosse o servidor Vite encerrado, confirmei no Web Inspector que a rejeição do chunk lazy sem Error Boundary deixava a raiz React vazia. Adicionei um limite de erro somente à rota de Configurações: em falha, mostra mensagem acessível e ações “Tentar novamente” e “Voltar ao app”, sem registrar stack/URL potencialmente local. Retry cria uma nova instância `React.lazy` e remonta o boundary, sem recarregar a janela nem descartar estado do app.

Arquivos: `apps/desktop/src/App.tsx`, `apps/desktop/src/components/settings/SettingsLoadBoundary.tsx` (novo), `apps/desktop/src/components/settings/SettingsLoadBoundary.test.tsx` (novo) e `apps/desktop/src/styles/shell.css`.

Validação: 2 testes do boundary passaram, incluindo importação rejeitada na primeira tentativa e sucesso na segunda; a suíte desktop completa passou com **53 arquivos / 250 testes**, `pnpm --filter @cactos-ide/desktop lint` passou e `pnpm --filter @cactos-ide/desktop build` passou. A janela QA em execução recebeu HMR e Configurações carregou normalmente depois da mudança; não forcei queda do servidor para exercitar o fallback dentro do app real, pois isso exigiria derrubar o Vite compartilhado em uso. Portanto, o comportamento do boundary está testado no React DOM e coberto no build, mas o cenário de recuperação na janela desktop real permanece não executado. O build mantém avisos não fatais de chunk >500 kB, comentário PURE de dependência e importação mista estática/dinâmica do módulo Tauri event.

`git diff --check` passou. Sem mudanças em credenciais, bancos, APIs remotas, publicação ou instalação pessoal.

### Landing page: correção de estilos e validação responsiva — 26/10/2026

Ao abrir `http://localhost:5173/` no Brave, a landing era entregue com o conteúdo HTML/React, mas sem a apresentação visual da marca. A página importava `styles.css`, porém o arquivo continha estilos de autenticação/admin e não definia as classes da landing (`.site-shell`, `.hero` e seções relacionadas). Corrigi esse defeito em `apps/web/src/styles.css`, cobrindo navegação, hero, cards Canvas/Terminal/Chat, fluxo, privacidade, FAQ, CTA, rodapé, modal de autenticação e pontos de quebra. Removi o `@import` de Google Fonts e usei fontes de sistema, evitando requisição de terceiros necessária apenas para tipografia. `apps/web/index.html` agora referencia o favicon da marca já existente em `public/brand/cactos-mark-green.png`.

Validação visual real no Brave: landing estilizada em viewport desktop e em emulação responsiva de 400×772; a largura do documento e do body foi medida em 400 px (sem overflow horizontal). Navegação principal, hero, três modos, FAQ e rodapé aparecem na árvore de acessibilidade. O modal de entrada/cadastro abriu, exibiu as opções de login/cadastro e os botões Google/GitHub; não submeti credenciais nem iniciei OAuth. A UI informa corretamente que OAuth ainda não está configurado. Console do navegador mostrou zero mensagens após HMR/atualização da página. A captura foi inspecionada na sessão, não salva como arquivo de evidência. A página é responsiva no navegador; isso não implementa nem testa Cactos Mobile.

Testes: `pnpm web:build` passou (`tsc` + Vite; CSS minificado gerado); `git diff --check` passou antes do registro. Nenhum serviço externo, conta, credencial ou endpoint de produção foi usado. Persistem como não validados o fluxo de cadastro/login real, OAuth, downloads autorizados pelo backend e telas da landing fora da página inicial/modal.

### Task Hub Trello: sincronização de quadro e metadados — 26/10/2026

Ao inspecionar a normalização existente, reproduzi um defeito de contrato: cartões abertos eram gravados como `unknown`, o parser só percorria `list.cards` (não o array `board.cards` retornado pela API) e a UI/cache descartavam lista, labels e checklists. A consulta à [referência oficial dos quadros de membro](https://developer.atlassian.com/cloud/trello/rest/api-group-members/) confirmou que `/members/{id}/boards` não documenta os parâmetros de cartões/checklists. A [referência oficial de recursos aninhados](https://developer.atlassian.com/cloud/trello/guides/rest-api/nested-resources/) documenta esses campos no endpoint do quadro; assim, a sincronização agora lista quadros primeiro e busca os dados aninhados somente do quadro explicitamente selecionado. Também valida que o quadro escolhido pertence à lista acessível.

O normalizador novo deriva estado normalizado do nome real da lista (mantendo separadamente o `listName` original), preserva labels, nomes de membros quando o provedor os fornece, prazos e checklists com itens/contagens reais; cartões sem lista informada continuam `unknown`. O Task Hub mostra a coluna de origem, labels e checklists sem fabricar metadados. O cache SQLite recebe migração aditiva `0021_trello_task_metadata.sql`, preservando os dados existentes e inicializando arrays vazios para linhas antigas. Adicionado limite de espera de até 10 segundos no helper dos testes de integração da API (antes: 1s), evitando falso negativo por carga do runner; a saída agora inclui o estado de encerramento do servidor.

Arquivos: `services/api/src/server.mjs`, `services/api/src/taskhub-trello.mjs` e teste (novos), `services/api/src/server.integration.test.mjs`, `services/api/package.json`, `apps/desktop/src/lib/taskhub-client.ts`, `apps/desktop/src/lib/runtime.ts`, `apps/desktop/src/components/TaskHubPane.tsx`, `apps/desktop/src-tauri/src/lib.rs`, `apps/desktop/src-tauri/migrations/0021_trello_task_metadata.sql` (novo) e `packages/shared-types/src/index.ts`.

Validação local: normalizador/rotas oficiais cobertos por 4 testes unitários; `pnpm --filter @cactos-ide/api test` passou **63/63**; `pnpm --filter @cactos-ide/api check` passou; `pnpm --filter @cactos-ide/desktop test` passou **56 arquivos / 274 testes**; lint desktop e build desktop passaram; `cargo fmt --check` e `cargo check` passaram; `cargo test ... aplica_todas_as_migrations_em_sqlite_em_memoria` passou e verificou as três colunas novas; `git diff --check` passou. O build desktop mantém aviso não fatal de bundle principal acima de 500 kB e mistura de import estático/dinâmico do módulo Tauri.

Não conectei conta Trello, não fiz requisições à API do provedor, não usei token/segredo e não alterei tarefas reais. Portanto, o contrato de endpoint e a transformação estão testados com fixtures, mas OAuth Trello e sincronização real ainda precisam de conta sandbox e configuração de aplicação Trello/Atlassian. Rate limits upstream e o limite operacional de 1.000 itens são comunicados como paginação incompleta quando detectados; a busca detalhada do quadro depende dos limites atuais do endpoint do provedor.

### Revisão de segurança SSH — 26/10/2026

Revisão estática direcionada dos argumentos e do armazenamento SSH. Os comandos locais usam argumentos separados (sem shell local), `BatchMode=yes`, `ConnectTimeout=8`, `StrictHostKeyChecking=yes` e `--` antes do destino; a chave privada não é copiada para o app, e a configuração guarda apenas o caminho opcional do arquivo de identidade e a preferência explícita de encaminhamento do agent. O painel informa que o teste não abrirá prompt de senha. Não encontrei desativação da validação de host nesta rota.

Não houve correção de código nesta checagem porque não foi reproduzido defeito. A cobertura existente verifica o terminador de opções e o modo de terminal; o acesso a arquivos remotos tem testes locais da guarda contra symlink com a limitação TOCTOU já descrita acima. Nenhuma conexão SSH real foi tentada: falta host sandbox autorizado e uma chave/SSH agent de teste. Status: **configuração e argumentos revisados; conexão, autenticação e comportamento em servidor remoto não validados**. `git diff --check` executado após este registro.

### Revalidação direcionada do MFA administrativo — 26/10/2026

Revisão do código confirmou que os fatores são armazenados por `user_id`, cifrados com AES-256-GCM e AAD vinculada ao usuário; o segredo em texto é entregue apenas na inscrição autenticada após revalidação de senha, com cabeçalho `Cache-Control: no-store`, necessário para cadastrar o autenticador. O antigo segredo global é ignorado. Sem chave de cifragem ou migração, a API responde em modo fail-closed; a migração não roda automaticamente. A cobertura existente verifica fatores distintos por administrador, cifra, TOTP/recovery, replay, rate limit e bloqueio das rotas. Não apliquei a migração em ambiente real.

Validação desta retomada: os três testes de integração direcionados (`MFA administrativo é individual...`, `produção exige chave...` e `MFA individual falha fechado...`) passaram, **3/3**, com API de teste em loopback e banco temporário. A primeira tentativa dentro do sandbox foi bloqueada pelo sistema (`listen EPERM`); a reexecução autorizada fora do sandbox passou. `git diff --check` passou. A configuração de segredo operacional e aplicação manual da migração continuam requisitos do mantenedor antes de habilitar o console em produção.

### Validação local do pacote de release/updater — 26/10/2026

Os três testes de `pnpm release:config:test` passaram, incluindo HTTPS obrigatório, artefatos assinados, tratamento opcional do certificado Windows e rejeição de timestamp inseguro. Também passaram quatro testes específicos de manifesto/updater: validação do formato estático Tauri, rejeição de target/assinatura inválidos, geração de metadados a partir de bundle assinado e união de targets multiplataforma.

`pnpm release:updater:check` sem argumento foi executado inicialmente e terminou com código 2 conforme o contrato CLI (uso: informar um caminho de `updater.json`); não existe manifesto real de release no workspace para validar. Os testes usam URLs e artefatos fixtures, portanto **não comprovam endpoint HTTPS publicado, chave privada do CI disponível, artefato assinado por ela ou atualização ponta a ponta**. O workflow gera artefatos e metadados para revisão manual, não publica release.

### Continuação da inspeção visual QA — 26/10/2026

Na retomada da janela `Cactos IDE Environment QA`, confirmei via árvore de acessibilidade a janela `main`, URL `tauri://localhost`, projeto fixture `CACTOS-QA-TEST`, aba `qa-notes.md` em estado “Salvo”, Canvas com uma nota e painel de arquivos listando o arquivo QA. Ao selecionar a aba do arquivo, a UI mostrou o editor Monaco e estado “Salvo”. Não alterei o conteúdo. A janela também exibiu painel de agentes, mas nenhum agente foi iniciado.

A automação reportou durante essa interação que o bundle `.app` em `apps/desktop/src-tauri/target/debug/bundle/macos/Cactos IDE Environment QA.app` havia sido alterado. Após a transição, a UI voltou temporariamente a “Carregando arquivo…”. Interrompi a inspeção visual para evitar atribuir comportamento à build errada ou interagir com um artefato em mutação. Portanto, esta observação confirma visibilidade e conteúdo acessível naquele instante, mas não constitui validação completa do editor nesta retomada; não foram testados salvar novamente, importação/exportação, configurações, reinício, nem navegação adicional.

`git diff --check` passou. O estado atual contém alterações locais em código, estilos, API e relatórios; foram preservadas sem tentativa de limpeza ou sobrescrita. O sinal de alteração do bundle precisa ser esclarecido antes de retomar o E2E visual: fixar a build QA em execução e garantir que nenhum rebuild/HMR substitua o artefato durante a sessão.

Após esta inspeção, `pnpm --filter @cactos-ide/desktop test` teve 7 timeouts no limite padrão de 5 s, com 288 testes passando. Reexecutei serialmente com `pnpm --filter @cactos-ide/desktop exec vitest run --maxWorkers=1 --testTimeout=15000`: **60 arquivos / 295 testes passaram**. Os sete casos que expiraram sob concorrência passaram serialmente, portanto o resultado aponta contenção/timeout do runner nesta máquina, não falha funcional reproduzível. `pnpm --filter @cactos-ide/desktop lint` e `git diff --check` também passaram. Permanecem avisos de `act(...)` em alguns testes, sem falhas na execução serial.

### QA visual de atualizações/Task Hub e correções de build — 26/10/2026

Reabri somente `dev.cactoside.envqafix`, a instância QA. A tela Configurações abriu em janela real e exibiu a seção Atualizações com versão `0.1.0`, plataforma/macOS Apple Silicon, preferências padrão e ações indisponíveis claramente sinalizadas. Ao clicar **Verificar agora**, o build em execução retornou `chave_publica_ou_endpoint_ausente_no_build` e não tentou rede externa; a captura/árvore também revelou que “Última verificação” continuava como “Ainda não verificado”, apesar da tentativa. O Task Hub mostrou zero tarefas reais no cache e conectores Trello, Notion, Linear e Jira desabilitados enquanto falta configuração/autorização; não conectei provedores nem alterei dados externos. O Canvas QA permaneceu aberto com um nó Nota. A árvore acessível confirmou o conteúdo; a captura visual foi inspecionada na sessão e não foi salva como arquivo.

Corrigi dois problemas de apresentação/estado do updater em `apps/desktop/src/lib/updater.ts` e `apps/desktop/src/components/settings/SettingsSections.tsx`: códigos internos conhecidos agora têm mensagem em português para a UI, e o timestamp de “Última verificação” é gravado no início da tentativa, inclusive quando o build não está configurado. Teste regressivo em `apps/desktop/src/lib/updater.test.ts` cobre ambos os casos. A instância QA aberta usa assets compilados anteriores; portanto a nova mensagem/timestamp foram validados por teste de unidade e build, mas ainda não por inspeção visual de uma nova instância.

Também resolvi erro de compilação presente no worktree: ao ampliar `PanelKind`, dois mapas em `apps/desktop/src/App.tsx` não cobriam `text`, `drawing` e `attachment`; acrescentei títulos para esses valores. O lint então apontou `no-control-regex` no novo validador de comando de shell e três diretivas ESLint obsoletas no novo estado de Canvas; substituí a expressão regular por inspeção de code points e removi as diretivas sem efeito.

Validação após as correções: `pnpm --filter @cactos-ide/desktop exec vitest run src/lib/updater.test.ts src/components/canvas/shell-command.test.ts src/components/canvas/model --maxWorkers=1` passou (**4 arquivos / 30 testes**); `pnpm --filter @cactos-ide/desktop lint` passou; `pnpm --filter @cactos-ide/desktop build` passou (`tsc -b` + Vite); `git diff --check` passou. O build ainda avisa que o bundle principal ultrapassa 500 kB e que o módulo Tauri event é importado estática e dinamicamente; são avisos de otimização, não falhas de build.

Revalidação da API nesta etapa: `pnpm --filter @cactos-ide/api check` passou. A execução de `pnpm --filter @cactos-ide/api test` no sandbox teve 11 falhas ambientais (`listen EPERM` em `127.0.0.1`); reexecutada com permissão de loopback e banco temporário, passou **63/63**, incluindo testes locais de MFA individual, OAuth/contratos de provedores, download e updater. Nenhum serviço externo ou dado de produção foi utilizado.

### Validação de compilação da nova integração do Canvas — 26/10/2026

O worktree agora contém uma integração do Canvas mais ampla (`CanvasWorkspace`, estado/comandos persistidos, registro de nós e componentes de nós). Preservei todas as alterações locais existentes; não fiz commit nem limpeza. O aplicativo QA `dev.cactoside.envqafix` estava fechado no início desta validação, então não o reabri nem tratei a compilação atual como teste visual da janela.

Validações no código atual: `pnpm --filter @cactos-ide/desktop exec tsc -b --pretty false` passou; `pnpm --filter @cactos-ide/desktop lint` passou; `pnpm --filter @cactos-ide/desktop exec vitest run --maxWorkers=1 --testTimeout=15000` passou **64 arquivos / 321 testes**; `pnpm --filter @cactos-ide/desktop build` passou (`tsc -b` + Vite) e `git diff --check` passou. O build emitiu avisos de chunk principal acima de 500 kB, imports Tauri estático/dinâmico mistos e comentários `@__PURE__` do Zod; nenhum bloqueou a compilação. A suíte registrou avisos não fatais de `act(...)` e `HTMLCanvasElement.getContext()` no ambiente Vitest.

No Rust, `cargo fmt --check` e `cargo check` passaram. O primeiro Clippy apontou uma closure redundante em `src/browser.rs`; simplifiquei para `.on_navigation(navigation_allowed)` e então `cargo clippy --all-targets --all-features -- -D warnings` passou. `cargo test` dentro do sandbox teve quatro falhas ambientais por bloqueio de `ps`/loopback; reexecutado com permissão fora do sandbox, passou **110/110 testes**, incluindo os testes novos de browser e os casos de processo/porta. O `git diff --check` também passou após essa alteração.

Esses resultados comprovam typecheck, lint, testes automatizados e build, mas **não** a execução dos novos nós/agentes, persistência visual do Canvas recém-integrado ou E2E na janela atual. O fluxo multiagente real permanece não validado; nenhum agente foi executado. Próxima etapa: iniciar uma instância QA isolada a partir do código/build atual e testar a edição/persistência de nós e conexões visualmente, sem usar a instalação pessoal; os testes com agentes seguem sujeitos à autorização explícita e ambiente descartável.

### Tentativa E2E visual da integração atual — 26/10/2026

Preparei configuração efêmera em `/private/tmp/cactos-qa/tauri.qa.conf.json` com identificador `dev.cactoside.envqafix`, `CACTOS_QA_DATA_STORE=1` e escopo de projeto `/private/tmp/cactos-qa/env-fix/projects`. A porta Vite padrão 1420 estava ocupada por um processo Node antigo do próprio diretório desktop, mas não respondia a conexões locais; não o encerrei. A instância QA foi iniciada em uma porta alternativa e abriu uma janela real. Logs Rust confirmaram geometria de janela e `runtime-ready`; o projeto fixture foi carregado. Na UI acrescentei um nó Nota descartável (contador passou de 1 para 2 nós), sem iniciar agentes.

Ao alternar para Terminal e Chat, a árvore de acessibilidade refletiu esses modos, mas a captura visual continuou mostrando o nó Canvas e depois uma área central vazia. Inspecionei o WebKit: a página carregou DOM legado (`cactos-center-mode-content`) e o recurso `index-Dn-vCByh.css`, enquanto a compilação Vite atual gerou `index-C2xl9s7m.css` e o código-fonte usa `CenterWorkspace`/`cx-center-slot`. Isso demonstra que a janela QA **não está consumindo os assets do código atual**, portanto esse comportamento não é evidência válida para atribuir defeito ao `CenterWorkspace` atual. Uma regra CSS tentada durante o diagnóstico foi removida por ser redundante; não ficou correção visual especulativa no código. O DevTools mostrou também bloqueio CSP da fonte remota Google Fonts, não fatal.

Resultado: janela QA e fixture acessíveis; criação de nó observada; navegação de modo **PARCIAL/INCONCLUSIVA**, pois há divergência comprovada entre assets carregados e fonte atual; execução de `pwd`, Chat com agente e fluxo de agentes **NÃO VALIDADA** nesta janela. O bloqueador restante é fazer o processo `tauri dev` usar o `devUrl` Vite configurado em vez do frontend legado embutido, sem parar o processo 1420 desconhecido. Nenhuma conta externa, operação remota ou dado fora do fixture foi utilizado.
