# Etapa 5 — Canvas visual profissional

Data: 26/10/2026 · Escopo: Canvas e integrações indispensáveis. Sem commit, push, deploy ou alteração de produção; instalação pessoal intocada. A sessão macOS segue sem E2E nativo comprovado por mim: capturas em `assets/etapa5-canvas/` vêm de Brave headless com **IPC simulado (não é E2E nativo)**. O restante é coberto por testes unitários, de componente e de integração em Rust (PTY, disco e Git reais).

## 1. Auditoria (antes)
| Item | Situação |
|---|---|
| Canvas | `App.tsx` concentrava ReactFlow, persistência, modelos, tarefas externas e preferências (~350 linhas misturadas) |
| Abertura de projeto | `activateProject`/init abriam um Canvas sozinhos; o backend criava um workspace "Principal" em todo projeto novo (4 pontos) |
| Nós | cartões de tamanho fixo (`w-[420px]`); **Agente** enviava o prompt para a aba de Chat (`cactos-ide:open-agent-chat`); **Terminal** era um texto estático ("Abra o modo Terminal…"); Browser/Git/Tarefas eram cartões decorativos |
| Persistência | painéis/conexões em tabelas, mas `title` nunca era atualizado (upsert só tocava x/y/w/h/data); `layout` do workspace não era gravado; funções (`onDelete`) iam dentro do JSON do painel |
| Sidebar | só abrir canvas; sem renomear, duplicar ou excluir; nome gerado como `Canvas N` podia colidir após exclusões |
| Backup do legado | `legacy-backup-canvas/` (CanvasNode antigo e App.tsx antes da extração) |

## 2. Sequência de implementação — estado por item
| Requisito | Estado |
|---|---|
| 1. Abrir/criar/clonar projeto **não** cria Canvas, agente ou terminal; empty state com logo original, frase e só atalhos reais (⌘K, ⌘T, ⌘B); distinção Home sem projeto × projeto sem aba × canvas vazio | IMPLEMENTADO E TESTADO (testes + captura `90`) |
| Backend não cria mais o workspace "Principal" em projetos novos (dados existentes preservados); clicar em "Canvas" sem nenhum abre o primeiro ou cria um explicitamente | IMPLEMENTADO E TESTADO |
| 2. Sidebar: lista com indicador de ativo, **+**, renomear inline (F2/duplo clique, Enter/Esc, validação inline e no backend), duplicar (painéis e conexões com novos IDs), excluir com confirmação e avisos; `rename/delete/duplicate_workspace` | IMPLEMENTADO E TESTADO (Rust com SQLite real, 6 testes de UI); ordenar e buscar canvas **não** feitos |
| Fechar aba ≠ fechar canvas ≠ excluir canvas | Fechar aba mantém o canvas na sidebar; excluir remove o canvas e avisa que terminais/arquivos abertos como aba **continuam** (não são encerrados) |
| 4. Core: toolbar flutuante (selecionar, +, texto, desenhar, anexar, organizar, enquadrar, zoom, desfazer/refazer, configurações), pan por rolagem/espaço/botão do meio, zoom por pinça/⌘+rolagem/botões, seleção simples e múltipla (caixa e Shift), arrastar, redimensionar por bordas e cantos (mínimos por tipo), snapping opcional, minimapa opcional, alinhar (6 modos), distribuir, frente/trás, duplicar, setas do teclado | IMPLEMENTADO E TESTADO (modelo e hook); gestos de ponteiro/trackpad só em captura |
| Organizar e enquadrar com efeito real (algoritmo determinístico sem sobreposição; enquadra os nós reais); desfazer/refazer | IMPLEMENTADO E TESTADO (11 + 12 testes) |
| Persistência atômica e versionada: `save_workspace_panels` (transação, validação, 512 KiB por painel), `save_workspace_layout` (JSON v2 com viewport), migração do layout `{}` e de agentes legados | IMPLEMENTADO E TESTADO |
| 5. Menu **Adicionar painel** com ícone, descrição, busca e teclado; "Bloco de notas" e "Navegador"; itens indisponíveis dizem o motivo | IMPLEMENTADO E TESTADO |
| Agente CLI: seletor com os adapters **detectados** (local ou SSH), instalado/não instalado, autenticação "não verificada", "Detectar novamente", "Configurar agentes" | IMPLEMENTADO E TESTADO |
| 6. Nó Agente e Nó Terminal = **PTY real** (`TerminalView`: ANSI, resize, copiar/colar, scrollback), no diretório do projeto, independentes entre si, **nunca Chat**; a CLI é iniciada escrevendo só o executável detectado, entre aspas, no shell de login (sem argumentos presumidos); nós restaurados começam **parados**; encerrar/reiniciar com confirmação; "Abrir pasta no iTerm2" (macOS, ação separada) | IMPLEMENTADO E TESTADO (PTY real em Rust: CLI de teste interativa, caminho com espaço e aspas); **UI no Tauri real NÃO VALIDADA** |
| 7. Bloco de notas (autosave 500 ms, contagem, copiar, exportar `.md` pelo diálogo nativo, comando validado) e Texto livre (clique no quadro cria; duplo clique edita; tamanho, negrito, alinhamento, cor por tokens; vazio não deixa órfão) | IMPLEMENTADO E TESTADO |
| 8. Desenho (lápis, 6 cores incluindo vermelho, 3 espessuras, borracha, coordenadas do canvas) e Anexo (seletor nativo e arrastar-soltar via evento do Tauri, referência ao caminho, prévia só de imagens ≤ 4 MiB com assinatura conferida, arquivo ausente tratado, "Mostrar no gerenciador" em vez de abrir/executar) | IMPLEMENTADO E TESTADO (Rust + componente); o gesto de desenhar e o arrastar-soltar **não** foram exercitados em janela real |
| 9. Navegador: modal "Novo navegador" (URL validada, nome, mecanismo único real, perfil **isolado / do canvas / global**); janela de **WebView real** com armazenamento separado por perfil (macOS `data_store_identifier`, outros `data_directory`), sem acesso ao IPC; sonda `X-Frame-Options`/CSP; prévia em iframe só no perfil global e quando o site permite; voltar/avançar/recarregar na janela | IMPLEMENTADO E TESTADO (validação, perfis, sonda em Rust); **janela real não aberta nesta sessão** |
| 10. Git no Canvas = o próprio painel Git da Etapa 2 (sem duplicar lógica; confirmações e indisponibilidade em SSH preservadas) | IMPLEMENTADO (reuso); sem teste novo além dos existentes |
| 11. Tarefas no Canvas = o Task Hub existente (conectores, estados, "Conectar"/"Tentar novamente"); tarefas externas arrastadas viram cartões; sem dados de exemplo | IMPLEMENTADO (reuso) |
| 12. Barra contextual por nó (Conectar, Comentar, Abrir, Duplicar, Excluir) e da seleção múltipla; **comentários** locais por nó (persistem, não vão a agentes); **conexões visuais** com rótulo editável e remoção | IMPLEMENTADO E TESTADO |
| 12. **Conexões executáveis** (contrato de entrada/saída, prévia de payload, aprovação, logs, cancelamento) | **NÃO IMPLEMENTADO de propósito**: nenhuma aresta executa, envia prompt ou compartilha arquivo; a UI avisa que a conexão é só visual |
| 13/14. Componentização (`CanvasWorkspace`, `CanvasNodeFrame`, nós por tipo, `AddPanelMenu`, `CanvasToolbar`, `DrawingLayer`, `CanvasEdge`, hooks/stores/modelo puro), estado efêmero (PTY/webview) separado do persistido, comandos validados | IMPLEMENTADO |

## 3. Arquivos
Novos: `components/canvas/**` (workspace, frame, toolbar, menu, nós, modelo puro, estado), `startup`-independente; `lib/canvas-names.ts`; `styles/canvas.css`; Rust: `browser.rs`; comandos `rename/delete/duplicate_workspace`, `save_workspace_panels`, `save_workspace_layout`, `open_in_iterm`, `attachment_info/preview`, `reveal_attachment`, `write_text_export`. Alterados: `App.tsx` (canvas extraído, sem abertura automática), `ProjectTree/Sidebar`, `lib.rs`, `Cargo.toml` (+`base64`, `uuid v5`), `shared-types` (+`text`, `drawing`, `attachment`). Removido com backup: `components/CanvasNode.tsx`.

## 4. Testes
| Verificação | Resultado |
|---|---|
| tsc, ESLint, build, clippy `-D warnings`, fmt, `git diff --check` | ok |
| Vitest | **349 testes / 66 arquivos** (321 no início desta etapa) |
| `cargo test` | **110** (101 → 110: CRUD de canvas, lote atômico, anexos, exportação, navegador ×5, CLI interativa no PTY) |
Novos: modelo (11), snapshot (6), hook (12), nós/diálogos (16), sidebar de canvas (6), nomes (3), URL do navegador (3), shell (4).

## 5. Limitações e riscos
1. **Nada disto foi visto na janela Tauri real por mim.** Gestos de ponteiro (desenhar, arrastar-soltar de arquivos, redimensionar), a janela de WebView e o PTY pela UI dependem de validação manual.
2. xterm sob `zoom ≠ 100%`: o tamanho do PTY acompanha o contêiner, mas a seleção com o mouse pode errar de posição (limitação conhecida de transformações CSS).
3. Ao trocar de canvas, nós de terminal desmontam e reconectam à sessão viva pelo runtime; ao reiniciar o app, ficam parados ("Reconectar" só funciona se a sessão ainda existir).
4. Perfis de armazenamento do navegador: `data_store_identifier` exige macOS 14+; em versões antigas o comportamento do WebKit pode compartilhar dados.
5. Ordenar/buscar canvas, conexões executáveis, edição em lote de estilos de texto e "Abrir/Expandir" do navegador em aba ficam como próximos passos.
6. Windows/Linux: caminhos e sinais tratados sem POSIX no Rust novo, mas **sem execução** nesses sistemas.
