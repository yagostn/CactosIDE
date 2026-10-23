# Progresso

Atualizado em 2026-10-22.

## Estado atual

Fase 01 — fundação: em andamento.

## Implementado

- Monorepo pnpm com `apps/desktop` e `packages/shared-types`.
- Frontend React + TypeScript strict + Vite.
- Tema dark-first e componentes visuais iniciais.
- Canvas com `@xyflow/react`, nós personalizados, handles, edges e minimap.
- Sidebar, painel contextual, command palette e barra de status.
- Diálogo para criar projeto.
- Shell Tauri 2 configurada.
- Backend Rust com `sqlx`, SQLite, migration inicial e modo WAL.
- Comandos Tauri para inicializar runtime, listar/criar projetos e persistir painéis.
- Carregamento do workspace inicial e restauração de painéis persistidos no canvas.
- Ícone customizado e bundle `.app` macOS gerado com sucesso.
- CI inicial para frontend e Rust.
- Documentação inicial de arquitetura, decisões e continuidade.

## Ainda não validado

- Teste de execução visual da janela Tauri ainda não realizado nesta sessão.
- Empacotamento `.dmg` falha no ambiente atual porque `hdiutil` retorna `Dispositivo não configurado`.
- PTY, Monaco, Git, agentes, SSH, browser e workflow engine ainda não implementados.

## Próxima tarefa

Iniciar a Fase 02 com seleção nativa de diretório, projetos recentes e troca explícita de workspace.
