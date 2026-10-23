# Workflow IDE

IDE desktop local-first para desenvolvimento de software com múltiplos agentes, canvas espacial, terminais reais e integração progressiva com Git.

## Estado atual

A Fase 01 está em implementação: monorepo pnpm, shell Tauri 2, frontend React/Vite, canvas espacial e persistência SQLite inicial. O estado verificável fica em [`docs/PROGRESS.md`](docs/PROGRESS.md).

## Desenvolvimento

Pré-requisitos para a shell desktop:

- Node.js LTS e pnpm 10.
- Rust stable via `rustup`.
- Xcode Command Line Tools no macOS.

```bash
pnpm install
pnpm dev
pnpm --filter @workflow-ide/desktop tauri dev
```

O primeiro comando executa o frontend no navegador. O segundo executa a janela Tauri quando Rust e as ferramentas nativas estiverem instalados.

## Princípios

- O frontend solicita operações ao backend Rust por contratos tipados.
- Workspace, workflow e session são entidades diferentes.
- O canvas representa recursos de desenvolvimento e contexto compartilhado.
- Integrações externas só são consideradas prontas depois de validação real.
- Credenciais e segredos não são persistidos pelo frontend.

## Licença

MIT. Consulte [`LICENSE`](LICENSE).
