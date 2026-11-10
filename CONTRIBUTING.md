# Contribuindo

O código-fonte é proprietário. Contribuições são aceitas de membros e colaboradores autorizados.

## Fluxo

1. Atualize `main` e crie uma branch curta (`feat/...`, `fix/...`, `docs/...`).
2. Mantenha operações de sistema no backend Tauri/Rust e contratos explícitos na fronteira com a interface.
3. Faça commits no padrão Conventional Commits.
4. Atualize README, Changelog ou documentação técnica quando o comportamento público mudar.
5. Abra um pull request para `main` e descreva risco, validação e impacto de migração.

## Validação local

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm test
pnpm build
pnpm api:check
pnpm api:test
pnpm release:config:test
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
```

Rode também os testes específicos do componente alterado. Não publique release nem execute deploy de produção a partir de uma branch de contribuição.

## Dados e segredos

Nunca inclua `.env`, tokens, chaves privadas, certificados, bancos SQLite, WAL/SHM, dumps, logs com credenciais ou arquivos de usuários. Use fixtures fictícias e confirme o diff staged antes do push.
