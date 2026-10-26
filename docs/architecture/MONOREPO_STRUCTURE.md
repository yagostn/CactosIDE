# Estrutura do monorepo

## Aplicações e serviços

| Caminho                 | Responsabilidade                                                                                                                                                                      | Execução                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `apps/desktop`          | Aplicativo Tauri 2, frontend React/TypeScript, editor, Canvas, Terminal e Chat. `src-tauri/` contém o runtime Rust, comandos, persistência local, migrações e configuração de bundle. | `pnpm --filter @cactos-ide/desktop dev` para Vite; `pnpm --filter @cactos-ide/desktop tauri dev` para a janela desktop. |
| `apps/web`              | Landing page pública e rotas da experiência web, incluindo o console administrativo. A autenticação e as rotas admin permanecem no mesmo app para evitar duplicação.                  | `pnpm --filter @cactos-ide/web dev`                                                                                     |
| `services/api`          | Serviço Node.js de identidade, sessões, OAuth, downloads, telemetria mínima, administração, MFA e conectores suportados do Task Hub.                                                  | `pnpm --filter @cactos-ide/api dev` ou `pnpm --filter @cactos-ide/api start`                                            |
| `packages/shared-types` | Tipos/contratos compartilhados, atualmente publicados internamente como `@cactos-ide/shared-types`.                                                                                   | Consumido pelo workspace pnpm.                                                                                          |

## Documentação e relatórios

- `docs/architecture`: arquitetura e decisões técnicas.
- `docs/development`: configuração, ambiente e continuidade do desenvolvimento.
- `docs/features`: plano, progresso e limitações funcionais.
- `docs/integrations`: documentação de integrações, incluindo Task Hub.
- `docs/deployment`: distribuição, assinatura, notarização e processo de releases.
- `docs/security`: autenticação, administração e práticas de segurança.
- `reports/audits`: auditorias e resultados históricos de verificação.
- `reports/qa`: relatórios e matrizes de testes funcionais.

Pastas não são criadas apenas por convenção; novas categorias devem aparecer quando houver documentos que as justifiquem.

## Workspace e comandos

O `pnpm-workspace.yaml` inclui `apps/*`, `packages/*` e `services/*`. Os nomes de pacote existentes foram mantidos, portanto filtros como `@cactos-ide/api` não dependem do caminho físico.

Na raiz:

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm --filter @cactos-ide/desktop tauri dev
pnpm --filter @cactos-ide/web dev
pnpm --filter @cactos-ide/api dev
pnpm --filter @cactos-ide/desktop lint
pnpm --filter @cactos-ide/desktop test
pnpm web:build
pnpm api:check
pnpm api:test
```

Comandos Rust devem ser executados em `apps/desktop/src-tauri`, conforme os workflows de CI. Builds desktop continuam usando o `tauri.conf.json` e os identificadores existentes; esta reorganização não altera bundle IDs, banco local, migrations, capabilities ou diretórios de dados.

## Fluxos e limites

- A landing e o console administrativo usam `apps/web`; chamadas autenticadas e autorização server-side pertencem a `services/api`.
- O desktop chama a API por configuração de ambiente, sem compartilhar credenciais ou dados locais automaticamente.
- A aplicação Web e o desktop não importam módulos dependentes de APIs nativas Tauri.
- `apps/admin` não foi criado porque o console atual está integrado ao Web e não há uma fronteira independente validada.
- Ainda não há `packages/ui` ou `packages/config`: não foi identificada extração segura e reutilização suficiente para justificar novos pacotes.
- Scripts compartilhados de release permanecem em `scripts/`; workflows continuam em `.github/workflows/`.

## CI, releases e publicação

Os workflows mantêm seus jobs e aprovações atuais. Apenas caminhos de código foram atualizados para `services/api`; artefatos de builds continuam dentro dos diretórios `target/` já usados, ignorados pelo Git. O workflow manual de release não foi executado e esta reorganização não publicou artefatos.

Qualquer futura separação do console admin ou extração de pacotes deve ser feita em mudança independente, com testes de rotas, autenticação, import graph e build antes de alterar limites de runtime.
