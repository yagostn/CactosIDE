# Etapa 4 — Design system e padronização visual

Data: 26/10/2026 · Escopo: `apps/desktop`. Sem commit, push, deploy ou alteração de produção. Logo e assets da marca intocados. A mensagem do pedido chegou **cortada na Fase 6** ("- m…"); executei até onde o texto permitia.
Sessão macOS continua **bloqueada**: nenhuma validação em janela Tauri real. Capturas em `assets/etapa4/` vêm de Brave headless com **IPC simulado** (não é E2E nativo).

## 1. Auditoria (Fase 1)
Medições feitas nos CSS próprios (excluindo o bundle Tailwind `styles.css`) e nas classes `text-[Npx]`:
| Item | Antes | Depois |
|---|---|---|
| Tamanhos de fonte distintos | 22 (de 8 px a 30 px; ~120 declarações entre 8 e 10,5 px) | mínimo 11 px; escala `--text-xs…2xl` (11/12/13/15/18/22) |
| Raios de borda | 15 valores | tokens `--radius-xs/sm/md/lg/xl`; limpeza dos valores soltos fica pendente |
| Texto discreto (`--faint`) | ~3,3:1 no escuro (reprova AA) | `oklch(62%)`/`50%`: ≥ 4,5:1 estimado (cálculo, não medição em tela) |
| Controles | altura 24/26/28/30 misturadas | tokens `--control-sm/md/lg` (migração parcial) |
| Foco | por componente | `:focus-visible` global com `--ds-focus` |
| Movimento | só preferência do app | + `prefers-reduced-motion` global |

Tabela antes/depois por superfície:
| Superfície | Problema | Ação | Estado |
|---|---|---|---|
| Chat (composer) | chips de agente, select "Somente leitura/Acesso controlado" e popover de configurações sobre a digitação; ícone de robô; respostas sem identidade | redesign completo (§3) | FEITO e testado |
| Sidebar | bloco duplicado "Local / Nesta máquina" acima da conta | removido; "abrir terminal SSH" migrou para o host da barra inferior | FEITO e testado |
| Configurações › Agentes | lista sem ícone/fornecedor/status; permissão do agente só no composer | ícones, CLI, versão, host, autenticação "não verificada"; permissão padrão com confirmação | FEITO e testado |
| Task Hub | botão verde brilhante, abas e inputs fora do padrão | `Button`, `SegmentedControl`, `SearchInput`, `Select` | PARCIAL (usa `window.prompt/confirm` em ações remotas; não migrado) |
| Fontes pequenas (Canvas, Task Hub, Update, painéis) | 9–10,5 px | piso 11 px em CSS e Tailwind | FEITO; revisão visual só de Canvas/Task Hub/Chat/Git/Processos/Settings |
| Menus | menu do composer cobria o campo | `Menu` ganhou `anchorSelector` (ancora no composer) | FEITO e testado em captura |
| Terminal flutuante | botão colidia com o botão Enviar do Chat | posição padrão subiu (140 px) | FEITO |
| Git, Processos, Arquivos, modais de projeto, Home, onboarding | coerentes visualmente nas capturas | sem mudança estrutural nesta rodada | NÃO REFEITO (auditado por captura) |
| Canvas (nós), Editor, Workflow/Debug, SSH, Update dialog | não auditados em detalhe | — | PENDENTE |

## 2. Design system (Fase 2)
- `styles/design-system.css`: tokens semânticos (`--ds-canvas/surface/surface-elevated/hover/selected/border/text/text-secondary/text-muted/accent/success/warning/danger/focus`), escala tipográfica, espaçamento, raios, sombras, z-index de toast; variantes claro com `--ds-warning` e sombra próprios. Os tokens apontam para as variáveis aplicadas pelos temas existentes, então **nenhum tema foi quebrado**.
- `components/ui/`: `Button` (primary/secondary/ghost/danger, sm/md, loading), `FormField` (rótulo/descrição/erro ligados por `aria-describedby`), `Input`, `Textarea`, `SearchInput`, `Select`, `Switch`, `Checkbox`, `SegmentedControl`, `Badge`, `ShortcutHint`, `Skeleton`, `PanelHeader`, `Toast`, e reexport de `IconButton`, `Modal`, `ConfirmDialog`, `Menu`, `ContextMenu`, `Tooltip`, `EmptyState` (já existentes, Radix). Nenhuma biblioteca nova foi adicionada; **Avatar, Tabs, Popover, ScrollArea e Combobox dedicados não foram criados** (existem equivalentes locais: `AgentAvatar`, `Menu`).
- Guidelines: ícones lucide 13–16 px (traço padrão), controles 24/30/36 px, menus em portal com colisão e `anchorSelector`.

## 3. Chat (Fase 3)
- Coluna central de 760 px, cabeçalho discreto, rolagem que "cola" no fim e botão "Mais recentes" quando o usuário sobe.
- Estado vazio com a **logo original** (`/brand/cactos-mark-green.png`, arquivo intacto).
- **Um único dropdown de agente** (`AgentPicker`): todos os adapters reais; não instalados ficam desabilitados com "Não instalado neste host"; status "Detectado · versão · autenticação não verificada" (nunca "conectado" sem prova); busca quando há mais de 6; escolha persistida por projeto (`cactos-ide.chat-agent.v1`).
- Removidos do composer: select de permissão, botão/popover de configurações, chips de agente. **Segurança preservada:** o padrão continua **somente leitura**; a preferência `agentSandbox` só vira "escrita no projeto" em Configurações › Agentes CLI **após diálogo de confirmação**; novas conversas a usam, as existentes mantêm a permissão original; com escrita ativa o cabeçalho mostra o aviso "Escrita no projeto" e o menu do agente mostra a permissão vigente. Nenhuma permissão é promovida silenciosamente.
- Identidade de cada resposta: avatar/nome do agente **da sessão** (metadado persistido `agentId`), não do agente selecionado agora; sessão desconhecida usa ícone neutro; eventos de outra sessão não aparecem.
- Composer: textarea que cresce (até 200 px), Enter/Shift+Enter (ou ⌘/Ctrl+Enter, configurável em Configurações › Chat), envio/parar (usa `stopAgentSession`), anexos e voz preservados (`use-voice-capture`), erro com **Tentar novamente**, agente indisponível com explicação. Contratos de envio inalterados.
- Markdown seguro (`markdown.ts`): sem HTML, só links http(s), blocos de código com **copiar**.
- Cobertura: 11 testes do Chat + 4 do markdown + 3 de Configurações. **Não cobertos por teste:** concorrência real entre abas e SSH com agente real (sem backend/host autorizados).

## 4. Configurações (Fase 4)
Aplicado nas categorias Agentes e Chat; demais categorias foram apenas normalizadas por tipografia/tokens e revisadas em captura (Aparência, Geral, Agentes). Sem botões de "autenticar/testar conexão" porque o backend não os expõe — a UI diz "autenticação não verificada" em vez de simular sucesso. Ícones: os três assets já presentes em `public/logos` (Claude, OpenAI, Gemini); fallback neutro para outros.

## 5. Sidebar/host (Fase 6, parte recebida)
Bloco "Local / Nesta máquina" removido (`HostSelector.tsx` apagado, cópia em `legacy-backup-design/`). O popover do host da barra inferior agora lista os hosts SSH cadastrados com "abrir terminal" (sem IP/usuário), mantém "Testar conexão" e "Gerenciar hosts". Configurações e conta alinhados sem espaço vazio.

## 6. Verificação
| Item | Resultado |
|---|---|
| `tsc -b`, `eslint --max-warnings 0`, `vite build` | passaram |
| Vitest | **274 testes, 56 arquivos** (265 → 274 nesta rodada final; início da etapa: 252) |
| `cargo check`, clippy `-D warnings`, `cargo fmt --check`, `git diff --check` | passaram (Rust não foi alterado) |
| QA visual (IPC simulado) | Chat com histórico/markdown/menu, vazio, Configurações › Agentes/Aparência, Task Hub, Git, Processos |
| Janela Tauri real, Windows/Linux | **NÃO VALIDADO** |

Backups: `legacy-backup-design/` (HostSelector, ChatWorkspace e seu teste antigos). Arquivos novos principais: `components/ui/*`, `components/chat/*`, `styles/{design-system,chat}.css`.

## 7. Pendências e riscos
1. Fases 5 (Git/Processos/Arquivos/modais de projeto) e restante da 6 (titlebar nativa) não foram refeitas; só normalizadas por tokens/tipografia.
2. Task Hub ainda usa `window.prompt/confirm` (comentar, status Jira/Notion): migrar para `Modal`/`FormField` exige cuidado com contratos.
3. Contraste AA foi calculado para o texto discreto; falta medir automaticamente todos os temas (8) e o tema personalizado do terminal.
4. Elevar o piso de fonte para 11 px pode apertar layouts densos (Canvas, status bar) — conferir na janela real.
5. Avatar/Tabs/Popover/ScrollArea/Combobox dedicados e limpeza dos 15 raios soltos seguem pendentes.
6. Conversas concorrentes, reabertura e SSH do Chat dependem de teste com backend real.

## 8. Rodada de fechamento (26/10/2026)
- **Titlebar (validado pelo usuário na janela real):** `trafficLightPosition` y 16→19 deixou as luzes alinhadas à marca. Rust força `TitleBarStyle::Overlay` e título vazio em runtime no macOS, porque um `--config` que informe `app.windows` **substitui o array inteiro** e perdia o overlay (causa da faixa nativa dupla vista em "Isolated QA 4"). "Voltar ao app" nas Configurações ganhou largura do conteúdo e alinhamento na faixa (`.cx-titlebar .cx-back`).
- **Diálogos nativos eliminados:** novo `shared/dialogs.tsx` (`askConfirm`/`askText` + `DialogHost` em `main.tsx`) no lugar de **todos** os `window.prompt/confirm` (Task Hub – comentar/status/transição Jira/propriedade Notion, Workflow – cancelar, SSH – remover, Ambiente – executável/argumentos/aplicar VS Code, voz – consentimento). Foco preso, Esc cancela, fila de pedidos, botão de perigo para ações destrutivas; sem host montado (testes isolados) cai no nativo. Contratos dos chamadores intactos.
- **Raios:** 77 declarações `border-radius` migraram para `--radius-xs/sm/md/lg/xl` (ficam só `99/999px` das pílulas); `--radius-sm` 5→6 px.
- **Contraste AA verificado por teste** (`lib/contrast.test.ts`, conversão OKLCH→sRGB própria, 8 temas × fundo/sidebar/card × principal/secundário/discreto). O teste achou falhas reais em Midnight, Aurora, Graphite, Nord e Solarized (discreto 3,9–4,4:1); corrigi `TEXT_TONES` (escuro: secundário 84 %, discreto 77 %; claro: 45 %/50 %). Efeito colateral: menos distância de hierarquia entre os tons no escuro. Texto da UI sobre superfícies fora das três testadas (hover, selected, badges coloridos) **não** foi medido.
- **Resultados:** Vitest **283 testes / 57 arquivos** (rodado com `--testTimeout=40000`: a máquina esteve com load average 25–60 por apps externos e fez testes de 5 s estourarem de forma aleatória; sem a carga passam no padrão), `tsc`, `eslint`, `vite build`, clippy `-D warnings`, `fmt`, `git diff --check` ok.

### Ainda pendente
Fases 5 e 6 do prompt original (Git/Processos/Arquivos/modais de projeto e o que vinha após o corte) não receberam redesign estrutural, só tokens/tipografia; Canvas (nós), Editor e Workflow/Debug sem auditoria visual detalhada; Avatar/Tabs/Popover/ScrollArea/Combobox dedicados não criados; validação em janela real além da titlebar; Windows/Linux.
