# Setup de desenvolvimento

No macOS, a documentação oficial do Tauri recomenda Xcode ou Xcode Command Line Tools para desenvolvimento desktop e Rust via `rustup`. O projeto usa pnpm como gerenciador JavaScript.

```bash
xcode-select --install
curl --proto '=https' --tlsv1.2 https://sh.rustup.rs -sSf | sh
corepack enable
pnpm install
pnpm --filter @workflow-ide/desktop tauri dev
```

O instalador Rust deve ser executado de acordo com a política do ambiente. Não inclua tokens ou credenciais em arquivos de configuração.
