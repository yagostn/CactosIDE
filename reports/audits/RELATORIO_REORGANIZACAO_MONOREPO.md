# Relatório de reorganização do monorepo

## Resumo

A estrutura foi reorganizada sem recriar aplicações nem remover conteúdo. Desktop e Web permaneceram em `apps/`; a API passou de `apps/api` para `services/api`; documentação e relatórios existentes foram categorizados. O console administrativo continua integrado à Web para manter uma única superfície de autenticação e evitar duplicação de rotas.

## Estado anterior e proteção

Antes da movimentação, `git status --short` registrava 87 entradas modificadas ou não rastreadas. Havia alterações preexistentes em código Tauri/Rust, frontend desktop, API e Task Hub, workflow CI, README/licença, tipos, lockfile, scripts, migrations e relatórios. Todas foram preservadas; nenhum commit, push, deploy, publicação, migração de banco ou alteração de credenciais foi feito.

Arquivos locais identificados fora do fluxo de movimentação: caches/builds ignorados em `node_modules`, `.pnpm-store`, `apps/*/dist` e `apps/desktop/src-tauri/target`. Não foram movidos ou apagados. Os arquivos `.env.example` foram preservados nos seus respectivos projetos. Nenhum banco local foi encontrado pelo inventário superficial de nomes `*.sqlite*` e `*.db` fora de dependências/artefatos.

## Mapa de caminhos

| Caminho antigo             | Caminho novo                         | Status                                                                 |
| -------------------------- | ------------------------------------ | ---------------------------------------------------------------------- |
| `apps/api/**`              | `services/api/**`                    | Movido, conteúdo mantido; importers do pnpm e referências atualizados. |
| `docs/ARCHITECTURE.md`     | `docs/architecture/ARCHITECTURE.md`  | Movido; referência ao serviço atualizada.                              |
| `docs/DECISIONS.md`        | `docs/architecture/DECISIONS.md`     | Movido.                                                                |
| `docs/ENVIRONMENT.md`      | `docs/development/ENVIRONMENT.md`    | Movido; referências atualizadas.                                       |
| `docs/NEXT_STEPS.md`       | `docs/development/NEXT_STEPS.md`     | Movido.                                                                |
| `docs/MASTER_PLAN.md`      | `docs/features/MASTER_PLAN.md`       | Movido.                                                                |
| `docs/PROGRESS.md`         | `docs/features/PROGRESS.md`          | Movido; links atualizados.                                             |
| `docs/KNOWN_ISSUES.md`     | `docs/features/KNOWN_ISSUES.md`      | Movido; referência aos resultados atualizada.                          |
| `docs/AUDIT_2026-10-24.md` | `reports/audits/AUDIT_2026-10-24.md` | Movido, conteúdo histórico preservado.                                 |
| `docs/TEST_RESULTS.md`     | `reports/audits/TEST_RESULTS.md`     | Movido, conteúdo histórico preservado.                                 |
| `docs/TASK_HUB.md`         | `docs/integrations/TASK_HUB.md`      | Movido.                                                                |
| `docs/WEB_BACKEND.md`      | `docs/security/WEB_BACKEND.md`       | Movido; caminhos da API/migration atualizados.                         |
| Relatórios QA na raiz      | `reports/qa/`                        | Quatro relatórios movidos; links entre relatórios atualizados.         |
| `apps/desktop/**`          | `apps/desktop/**`                    | Mantido.                                                               |
| `apps/web/**`              | `apps/web/**`                        | Mantido.                                                               |
| `packages/shared-types/**` | `packages/shared-types/**`           | Mantido; nome do pacote e imports preservados.                         |
| `.github/workflows/**`     | `.github/workflows/**`               | Mantidos; caminhos do serviço API revisados.                           |
| `scripts/**`               | `scripts/**`                         | Mantidos; imports da API atualizados.                                  |

## Decisões arquiteturais

- Não foi criado `apps/admin`: o console atual compartilha a aplicação Web, login e roteamento; extraí-lo sem uma fronteira independente testada aumentaria risco de regressão e duplicação.
- Não foram criados `packages/ui`, `packages/types` nem `packages/config` adicionais. O workspace já possui `packages/shared-types`, e não foi comprovada reutilização suficiente para separar UI/config sem criar dependências artificiais.
- Não foram criados diretórios vazios para deployment, segurança/performance em reports ou testes E2E. Conteúdo e artefatos existentes permanecem onde têm função.
- A configuração do Tauri, bundle identifier, migrations, capabilities, banco local e diretórios de dados não foram alterados por esta tarefa.

## Arquivos e referências atualizados

- `pnpm-workspace.yaml`: adiciona `services/*`.
- `pnpm-lock.yaml`: importer `apps/api` substituído por `services/api`; dependências não foram intencionalmente atualizadas pela movimentação.
- `README.md`: mapa do monorepo, documentação atual e comandos base.
- `.github/workflows/ci.yml` e workflow de release: caminhos do serviço/script validados; nenhum workflow foi disparado.
- `scripts/*.mjs`: imports de módulos de manifesto apontam a `services/api`.
- Links internos de documentação e relatórios foram atualizados.
- Criados `docs/architecture/MONOREPO_STRUCTURE.md` e `reports/README.md`.

## Testes e evidências

| Verificação                                                  | Resultado                                                                                                                                                     |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --lockfile-only --ignore-scripts`              | PASSOU; pnpm 10.28.0 reconheceu 5 projetos e atualizou o importer do lockfile sem executar scripts de lifecycle.                                              |
| Busca de referências obsoletas `apps/api` e caminhos antigos | PASSOU após atualização; ocorrências restantes da string `@tauri-apps/api` são dependências/imports do SDK Tauri, não caminhos do monorepo.                   |
| `pnpm install --frozen-lockfile --ignore-scripts`            | PASSOU; lockfile reconhecido como atualizado, sem executar lifecycle scripts.                                                                                 |
| `pnpm --filter @cactos-ide/desktop lint`                     | PASSOU.                                                                                                                                                       |
| `pnpm --filter @cactos-ide/desktop test`                     | PASSOU nesta repetição: 15 arquivos, 41 testes, 0 falhas.                                                                                                    |
| `pnpm --filter @cactos-ide/desktop build`                    | PASSOU nesta repetição; TypeScript e Vite concluíram. Avisos do Rollup sobre comentários `@__PURE__` do Zod e chunks acima de 500 kB não impediram o build. |
| `pnpm web:build`                                             | PASSOU nesta repetição; `tsc` e Vite concluíram.                                                                                                              |
| `pnpm api:check`                                             | PASSOU nesta repetição; `node --check` de todos os módulos configurados da API.                                                                              |
| `pnpm api:test`                                              | PASSOU nesta repetição: 58 testes, 0 falhas, incluindo limites HTTP e de tentativas de login.                                                                |
| `pnpm audit --prod`                                          | PASSOU nesta repetição: nenhuma vulnerabilidade conhecida.                                                                                                   |
| `cargo fmt --check`                                          | PASSOU nesta repetição.                                                                                                                                      |
| `cargo check`                                                | PASSOU nesta repetição.                                                                                                                                       |
| `cargo clippy --all-targets --all-features -- -D warnings`   | PASSOU nesta repetição.                                                                                                                                       |
| `cargo test`                                                 | PASSOU nesta repetição: 59 testes Rust, 0 falhas.                                                                                                             |
| `git diff --check` e `git diff --cached --check`             | PASSOU.                                                                                                                                                       |
| `node --check scripts/*.mjs` (executado individualmente)     | PASSOU para todos os scripts `.mjs` do diretório.                                                                                                             |
| Validação de links Markdown locais                           | PASSOU: 21 documentos verificados; links locais resolvem.                                                                                                     |
| E2E visual desktop                                           | Não executado nesta reorganização; a sessão macOS da QA previamente observada estava bloqueada na tela de bloqueio, portanto não se declara validação visual. |

## Pendências e riscos

- A instalação com lockfile congelado e as suítes atuais desktop, Web, API e Rust foram validadas; builds locais passaram. A CI ainda não foi disparada neste ambiente.
- Confirmar que a CI e workflow manual de release usam os caminhos corretos sem iniciar publicação.
- OAuth, VPS/SSH, provedores externos, assinatura/notarização e updater requerem ambientes/credenciais próprios e não são validados por uma mudança de organização.
- As entradas de trabalho preexistentes continuam no worktree e não foram agrupadas em commits.
- `git status --short` registrava 90 entradas ao final da etapa inicial e 91 na verificação de 2026-10-25; as alterações posteriores incluem os testes/documentação de Jira e outros arquivos do worktree. A contagem inclui trabalho preexistente e não representa somente esta reorganização. O worktree continua sem commit.

## Resultado

A reorganização estrutural está aplicada e as verificações automatizadas locais disponíveis foram repetidas: desktop (41 testes), API (52), Rust (59), build Web, build desktop, checks de API, formatação e Clippy passaram; `pnpm audit --prod` não encontrou vulnerabilidades conhecidas na última verificação. A compilação mais recente do frontend desktop passou após as alterações de OAuth e acessibilidade do modal de atualização. Isso comprova integridade de workspace, compilação e testes locais presentes; não comprova E2E visual, OAuth com provedores reais, escrita Jira externa, operação SSH externa, assinatura/notarização ou publicação de updater.

### Verificação complementar — 2026-10-25

Para substituir os números históricos acima, a execução mais recente registrou: `pnpm install --frozen-lockfile --ignore-scripts` aprovado (5 projetos); desktop com lint e build aprovados e 46 testes passando; `pnpm web:build` aprovado; `pnpm api:check` aprovado, API com 59 testes passando e `pnpm audit --prod` sem vulnerabilidades conhecidas; Rust com `cargo fmt --check`, `cargo check`, `cargo test --lib` (65 testes) e `cargo clippy --all-targets --all-features -- -D warnings` aprovados; `git diff --check` aprovado. O build desktop manteve avisos não fatais do Rollup sobre comentários `@__PURE__` do Zod e chunk principal acima de 500 kB. `git status --short` listou 95 entradas, incluindo alterações preexistentes e não atribuíveis somente à reorganização. E2E visual, CI remota e release continuam não executados.

### Verificação desta continuação — 2026-10-26

O inventário inicial desta continuação encontrou 96 entradas em `git status --short`. O worktree já continha as movimentações e adições da reorganização, além de alterações de produto, testes, migrations e assets; por isso, não foram repetidos `git mv` nem extraída a aplicação administrativa. Também não foram feitos commit, push, deploy, release, alteração de credenciais ou operação em banco. `pnpm install --frozen-lockfile --ignore-scripts` confirmou que o lockfile está sincronizado e que o workspace reconhece 5 projetos.

Verificações executadas nesta continuação:

| Comando | Resultado |
| --- | --- |
| `pnpm --filter @cactos-ide/desktop lint` | Aprovado. |
| `pnpm --filter @cactos-ide/desktop test` | Aprovado: 47 testes em 17 arquivos. |
| `pnpm --filter @cactos-ide/desktop build` | Aprovado; avisos não fatais do Rollup para comentários `@__PURE__` e chunk principal de aproximadamente 5,2 MB. |
| `pnpm web:build` | Aprovado. |
| `pnpm api:check && pnpm api:test` | Aprovado; 59 testes de API. |
| `cargo fmt --check` | Aprovado. |
| `cargo check` | Aprovado. |
| `cargo test` | Aprovado: 66 testes Rust. |
| `cargo clippy --all-targets --all-features -- -D warnings` | Aprovado. |
| `git diff --check` e `git diff --cached --check` | Aprovados. |

O estado final continuou com 96 entradas; nenhuma movimentação adicional foi necessária. `apps/admin` segue deliberadamente não extraído porque o console compartilha a aplicação Web e a autenticação atual. `packages/ui` e `packages/config` também não foram criados sem evidência de reutilização segura. A build apenas atualizou artefatos ignorados em `dist/`; não alterou fontes ou dados persistentes. As advertências de bundle grande permanecem como oportunidade de otimização, não como falha da reorganização. Testes visuais/E2E, CI remota, assinatura/notarização e publicação de release não fazem parte da validação estrutural realizada.
