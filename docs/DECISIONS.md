# Decisões arquiteturais

## ADR-001 — Monorepo pnpm com shell em `apps/desktop`

Mantém o frontend e a shell desktop próximos, mas permite adicionar website e pacotes compartilhados sem acoplar o domínio ao React.

## ADR-002 — Comandos Rust como fronteira de sistema

Operações de arquivos, banco, processos e credenciais devem ser implementadas em Rust e expostas por comandos/eventos Tauri. Isso mantém a política de segurança fora da interface.

## ADR-003 — SQLite com SQLx e WAL

SQLite atende ao modelo local-first e SQLx fornece queries verificáveis, migrations e acesso assíncrono com Tokio. WAL é habilitado para reduzir contenção entre leitura da UI e gravações de sessões.

## ADR-004 — Canvas representa recursos de desenvolvimento

Nós e conexões organizam agentes, terminais, editores, notas, tarefas e contexto. O modelo não deve herdar semântica de webhook ou automação empresarial.

## ADR-005 — Adaptadores de agentes começam por CLIs oficiais

O runtime detecta CLIs instalados e registra capacidades observáveis antes de criar sessões. O primeiro contrato usa os modos headless documentados por cada fornecedor: JSONL do Codex, `stream-json` do Claude Code e `stream-json` do Gemini CLI. A IDE não faz scraping de login, não extrai tokens de outros aplicativos e não trata detecção como autenticação.
