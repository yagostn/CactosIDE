# Cactos IDE

IDE desktop local-first para desenvolvimento de software com múltiplos agentes, canvas espacial, terminais reais e integração progressiva com Git.

## Estado atual

A base desktop está funcional em macOS com Tauri 2, React/Vite, Canvas, PTY local, editor, Git, GitHub CLI e adaptadores reais de agentes. Também existem uma landing web e uma API de identidade, downloads autorizados, telemetria mínima e console administrativo integrado à aplicação Web. O estado verificável fica em [`docs/features/PROGRESS.md`](docs/features/PROGRESS.md); a auditoria de escopo e os bloqueios estão em [`reports/audits/AUDIT_2026-10-24.md`](reports/audits/AUDIT_2026-10-24.md).

O mapa de responsabilidades do monorepo está em [`docs/architecture/MONOREPO_STRUCTURE.md`](docs/architecture/MONOREPO_STRUCTURE.md). O console administrativo permanece na aplicação Web para evitar duplicação de autenticação e rotas.

## Desenvolvimento

Pré-requisitos para a shell desktop:

- Node.js LTS e pnpm 10.
- Rust stable via `rustup`.
- Xcode Command Line Tools no macOS.

```bash
pnpm install
pnpm dev
pnpm --filter @cactos-ide/desktop tauri dev
pnpm --filter @cactos-ide/web dev
pnpm --filter @cactos-ide/api dev
pnpm web:build
pnpm --filter @cactos-ide/desktop build
pnpm --filter @cactos-ide/desktop tauri build
pnpm api:check
pnpm api:test
pnpm test
pnpm lint
```

`pnpm dev` executa o frontend desktop no navegador; `pnpm --filter @cactos-ide/desktop tauri dev` abre o aplicativo Tauri quando Rust e as ferramentas nativas estiverem instalados. `pnpm --filter @cactos-ide/desktop build` compila o frontend; `pnpm --filter @cactos-ide/desktop tauri build` gera os bundles locais configurados para a plataforma. Esse último comando não publica nem assina automaticamente uma release.

Os testes e verificações Rust são executados no diretório `apps/desktop/src-tauri`:

```bash
cargo fmt --check
cargo check
cargo test
cargo clippy --all-targets --all-features -- -D warnings
```

Para habilitar a autenticação obrigatória no desktop, copie `apps/desktop/.env.example` para um arquivo de ambiente do build e defina `VITE_REQUIRE_CACTOS_AUTH=true` junto de `VITE_CACTOS_API_URL`. A API possui configuração própria documentada em [`docs/security/WEB_BACKEND.md`](docs/security/WEB_BACKEND.md).

## Estrutura

- `apps/desktop`: IDE Tauri 2, frontend React e backend Rust.
- `apps/web`: landing page e console administrativo.
- `services/api`: API compartilhada de identidade, downloads e administração.
- `packages/shared-types`: contratos compartilhados.
- `docs/`: arquitetura, desenvolvimento, funcionalidades, integrações e segurança.
- `reports/`: auditorias e evidências históricas de QA.

## Princípios

- O frontend solicita operações ao backend Rust por contratos tipados.
- Workspace, workflow e session são entidades diferentes.
- O canvas representa recursos de desenvolvimento e contexto compartilhado.
- Integrações externas só são consideradas prontas depois de validação real.
- Credenciais e segredos não são persistidos pelo frontend.

## Licença e distribuição

O software é gratuito para os usos autorizados, mas o código-fonte é privado/proprietário; não é open-source. Consulte [`LICENSE`](LICENSE). Cactos Mobile/PWA mobile não faz parte deste repositório nem desta entrega.
