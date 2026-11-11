# Changelog

## Unreleased

## [0.2.0-beta.2] - 2026-11-10

> Atualização do canal Beta. Quem instalou a `0.2.0-beta.1` recebe esta versão pelo updater do app, em Ajustes → Atualizações, sem desinstalar.

- Pipeline preparado para canais Alpha, Beta e Stable.
- Builds passam a incluir MSI para Windows e DEB para Linux, além de EXE e AppImage.
- OAuth do Task Hub vinculado à sessão Cactos que iniciou o fluxo.
- Processos MCP deixam de herdar variáveis de ambiente não autorizadas da IDE.
- Espaços, revisão e Task Hub atualizados no desktop desde a Beta 1.

## [0.2.0-beta.1] - 2026-11-10

> Primeira Beta pública. Os quatro instaladores publicados e seus checksums estão em
> [cactos-ide-releases](https://github.com/yagostn/cactos-ide-releases/releases/tag/v0.2.0-beta.1).

- Fundação do monorepo Cactos IDE.
- Canvas espacial com nós, conexões, painel contextual e persistência de posições.
- Runtime Tauri 2 com SQLite/WAL, projetos e workspaces.
- Seletor nativo de diretórios, explorer real e Monaco Editor com leitura e gravação segura de arquivos.
- Terminal nativo com portable-pty e painel xterm.js para shell local interativo.
- Git Manager inicial com status, diff staged/não staged, stage/unstage e commit local.
- File watcher nativo com `notify` e proteção contra sobrescrita silenciosa de edições externas no Monaco.
- Abas de arquivos no editor com troca e fechamento sem perder o estado do workspace.
- Persistência SQLite das abas abertas e do arquivo ativo por workspace.
- Diff visual Monaco baseado no `HEAD` e busca global textual pela command palette.
- Metadados de terminais persistidos em SQLite com histórico e estados de encerramento explícitos.
- Branches locais listadas e troca via `git switch` no painel Git.
- Git Worktrees reais com criação de branch própria e listagem no painel Git.
- Histórico recente de commits e indicação de arquivos em conflito com abertura direcionada no editor/diff.
- Process Manager local inicial com execução sem shell intermediário, logs em streaming, PID, estado, interrupção controlada, detecção de portas e health check TCP local.
- Reinício de processos e encerramento controlado do grupo de subprocessos em Unix e Windows.
- Sincronização Git remota explícita com fetch, pull fast-forward only, push para origin e indicadores upstream/ahead/behind.
- Integração GitHub via `gh` oficial com autenticação detectada, repositórios, pull requests e criação confirmada.
- Contratos compartilhados de processos, Git e GitHub com validação Zod das respostas do runtime.
- Testes de integração base para migrations SQLite em memória e filtragem do file watcher.
- Registry inicial de adaptadores de agentes com detecção real de Codex, Claude Code e Gemini CLI, capacidades declaradas e painel Agents.
- Primeira sessão Codex em modo `read-only`, com streaming JSONL, eventos persistidos, estado de sessão e cancelamento pelo backend.
- Retomada de sessões Codex por identificador externo, com registro persistente das mensagens do usuário.
- Permission Engine inicial com perfis por projeto, escopo controlado de escrita, aprovações persistidas e auditoria.
- Painel Agents com seleção de sandbox e decisão visual de aprovações antes de iniciar escrita.
- Auditoria das operações explícitas da UI para arquivos, processos, Git, worktrees e pull requests, com detalhes sensíveis omitidos.
- Ferramentas de agente para escrita de arquivos e execução de processos com autorização por sessão, escopo e aprovação persistida.
- Processos iniciados por agentes vinculados à sessão de origem no histórico persistente.
- Fundação persistente de Message Bus e Context Manager com mensagens tipadas, deduplicação, entrega controlada e contexto com proveniência.
- Painel Agents com envio de mensagens `MESSAGE` para sessões ativas e histórico de fila.
- Despacho explícito de mensagens queued para sessões Codex encerradas por retomada oficial.
- Dispatcher automático de mensagens pendentes após conclusão de sessão Codex, com retry limitado e claim concorrente.
- Validação real do protocolo Codex headless e retomada por `external_session_id` em modo `read-only`.
- Validação visual do bundle `.app` macOS: janela Tauri abriu, canvas e inspector foram restaurados, e Agents detectou Codex CLI e Claude Code reais; Gemini CLI foi reportado como ausente.
- Validação end-to-end do adaptador Codex pela UI: sessão `read-only` e retomada por `external_session_id` concluíram com eventos JSONL e respostas controladas.
- Painel Agents atualiza automaticamente o histórico do Message Bus quando uma sessão termina.
- Correção da persistência de mensagens com deduplicação no SQLite e teste de regressão para o índice parcial.
- Dispatcher automático validado na UI: mensagens passam de `queued` para `delivered` e retomam a sessão Codex por `external_session_id`.
- Adaptador Claude Code real em `read-only`, com protocolo `stream-json`, eventos persistidos, seleção na UI, cancelamento e retomada validada pela janela Tauri; escrita permanece bloqueada até a mediação de permissões do host.
- Claude read-only agora limita ferramentas a `Read,Glob,Grep` e a UI exige uma instrução explícita antes de qualquer retomada.
