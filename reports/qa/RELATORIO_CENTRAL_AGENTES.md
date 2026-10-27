# Central de agentes CLI (Configurações → Agentes)

Data: 2026-10-26. Testes com IPC simulado e `--help` das CLIs instaladas; **nenhum teste nativo Tauri/Windows/Linux executado**.

## Auditoria (antes de implementar)
- Detecção: `detect_agent_cli` (Rust, cache 5 min) + `detectAgentsProgressively`; remota: `detect_remote_agents` (só Codex, Claude, Gemini).
- Habilitar/desabilitar do onboarding: `environment_items.status` (SQLite). Persistência de UI: `localStorage` via `safe-storage` (mesmo mecanismo das preferências).
- PTY: `create_terminal` (login shell) + linha digitada; agentes no Canvas e no botão "+" usavam só o executável, sem argumentos.
- Registro: havia `AGENT_REGISTRY` (onboarding) e o catálogo Rust; agora há **um catálogo TS único** (`lib/agent-catalog.ts`), usado por Configurações, botão "+" e Canvas.

## Flags de permissão (conferidas no `--help` local)
| Agente | Pedir | Aprovar auto. | Acesso total |
|---|---|---|---|
| Claude Code | `--permission-mode manual` | `--permission-mode acceptEdits` | `--dangerously-skip-permissions` |
| Codex | `-a on-request -s workspace-write` | `-a never -s workspace-write` | `--dangerously-bypass-approvals-and-sandbox` |
| Gemini | `--approval-mode default` | `--approval-mode auto_edit` | `--approval-mode yolo` |
| Copilot | (padrão) | **não suportado** | `--allow-all-tools --allow-all-paths` |
| Cursor Agent | `--sandbox enabled` | `--sandbox enabled --force` | `--force --sandbox disabled` |
| Kiro | (padrão, `chat`) | `--trust-tools=fs_read,fs_write` | `--trust-all-tools` |
| Antigravity (`agy`) | (padrão) | `--mode accept-edits` | `--dangerously-skip-permissions` |
| OpenCode | não instalado/verificado: só "Configurações próprias" |
Secundários (Aider, Goose, Qwen Code, Amp, Droid): só documentação + "Configurações próprias"; marcados "Não verificado".

## Entregue
- Página com as 6 seções pedidas (host, padrão, permissões, instalados, disponíveis, avançadas), em português.
- Modos: Configurações próprias / Pedir aprovação / Aprovar automaticamente / Acesso total (confirmação explícita; nunca padrão). Global + individual, herança, modo efetivo, **modo não suportado cai em "próprias", nunca em acesso total**.
- Por agente: ativar/desativar (não afeta sessões abertas), padrão, caminho/versão, executável personalizado, argumentos extras (só `[A-Za-z0-9._:=/@+,-]`), comando efetivo (executável e argumentos separados), "Verificar login" (comando oficial de status, só código de saída; ação explícita) e "Conectar conta" (login oficial no PTY).
- Configurações por host (local e SSH separados), compatíveis com dados antigos (valores inválidos caem nos padrões).
- Botão "+" e Canvas usam as mesmas configurações; Chat usa o agente padrão explícito; automático tem prioridade editável.
- Removidos favoritos/recentes do menu "+".

## Limitações
- Sem instalação automática (só comandos para copiar + documentação).
- SSH: detecção remota só para Claude/Codex/Gemini; abrir agente em projeto remoto ainda é pelo Terminal.
- Os argumentos são digitados no shell do PTY, cada token entre aspas (não há `exec` direto de argv).
- Windows/Linux e fluxos de login reais não foram executados.

## Atualização: catálogo enxuto e agentes personalizados
- **Catálogo padrão = 8 agentes** (Claude Code, OpenAI Codex CLI, Gemini CLI, GitHub Copilot CLI, Cursor Agent, Kiro CLI [AWS], OpenCode, Antigravity [`agy`, verificado]). Aider, Goose, Qwen Code, Amp e Droid continuam no registro, mas só aparecem quando já estão **instalados**; nunca são oferecidos como "disponíveis". Nada de dados/configurações/sessões foi apagado.
- **Página** em 3 grupos: Agentes instalados (Abrir agente, Ativar/Desativar, Definir padrão, Configurar permissões), Agentes disponíveis (ícone, nome, desenvolvedor, descrição, SO, "Ver instruções"; sem rótulo "Não verificado") e **Seus agentes personalizados**.
- **Adicionar agente CLI** (modal): nome, comando, argumentos, caminho (Detectar), host, diretório (projeto atual), ícone (6 padrões ou imagem local PNG/JPEG/WebP/SVG ≤ 80 KB, com prévia), permissões fixas em "Configurações próprias", argumento de verificação opcional.
- **Testar conexão** (Rust `probe_executable`): procurar o executável não roda nada; só executa `<exe> <argumento de verificação>` (5 s, saída limitada) se o usuário preencheu o argumento e clicou. Argumentos/comando validados (lista de caracteres seguros). Não presume `--version`; versão não confirmada não bloqueia o cadastro. PTY: "compatível" = abre em terminal interativo (o agente não é executado no teste).
- **Permissões**: personalizados só "Configurações próprias"; nenhum `--yolo`/`--dangerously-*` é adicionado; argumentos conhecidos por reduzir proteções geram aviso discreto (não bloqueiam).
- **Integração**: botão "+" (seção "Agentes personalizados", só instalados e habilitados), Canvas (seletor), padrão/automático, editar/remover (remove só o cadastro), persistência por host (`agent-settings`), dados antigos compatíveis (cadastros inválidos descartados na leitura).
- **Testes**: Vitest 88 arquivos / 540 testes; cargo 131; tsc, eslint, build, fmt OK.
- **Limites**: teste de conexão só no computador local (SSH cadastra sem testar); abrir personalizado em host remoto não implementado; Windows/Linux e execução real em PTY não validados nativamente; Aider/Droid sem logo (iniciais).
