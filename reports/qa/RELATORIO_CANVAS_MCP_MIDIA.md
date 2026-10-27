# Canvas, MCP Hub, voz e mídia — auditoria e entrega (rodada 1)

Data: 2026-10-27. Escopo desta rodada: **auditoria completa do mapa pedido + implementação vertical do MCP Hub**
(backend Rust, cofre, handshake real, importação, sincronização reversível, UI e testes).
O restante do prompt (orquestração, supervisor, checkpoints, mídia/voz avançada etc.) **não foi implementado nesta rodada**
e está listado abaixo sem maquiagem.

## 1. Arquitetura encontrada (por inspeção do código)

| Camada | Estado |
|---|---|
| Desktop | Tauri 2 (Rust) + React 19/TS; zustand; SQLite (sqlx) no backend local; cofre do SO via `keyring` |
| Canvas | React Flow com nós: projeto, terminal PTY, navegador, notas, tarefas, Git, anexo, desenho, texto, tarefa externa; toolbar, minimapa, organizar/enquadrar, comentários |
| Agentes | Catálogo único (11 principais + personalizados), central de agentes, login por agente, detecção rápida; chat com adaptadores estruturados (Codex, Claude, Gemini) e **headless em texto** (Copilot, Cursor, Kiro, Antigravity, Grok) |
| Barramento | `send_agent_message` / `list_agent_messages` (SQLite) usados pelo painel de agentes; **sem supervisor** que decomponha/encaminhe |
| Git | worktrees (`git_create_worktree`), painel Git estilo Orca, GitHub CLI + OAuth Task Hub |
| SSH | conexões SSH, projetos remotos, detecção remota só de claude/codex/gemini |
| Voz/mídia | ditado por `SpeechRecognition` com consentimento no composer; anexos de arquivo no chat |
| MCP | **não existia** |

## 2. Entregue: MCP Hub (Configurações → MCP Hub)

- **Registro central** (`mcp-hub.json`, escrita atômica): nome, transporte (`stdio` / Streamable HTTP), comando+argumentos (sem shell) ou URL, variáveis/cabeçalhos, escopo (global/projeto), ambiente (`local` / `ssh:<id>`), agentes autorizados, ativo, origem, último teste.
- **Cofre de segredos**: valores marcados como secretos vão ao cofre do SO (`<bundle>.mcp`, conta `<id>:<chave>`); o JSON guarda só os **nomes**; os valores nunca voltam para a UI. Remover o servidor apaga os segredos.
- **Validação**: nome, comando sem metacaracteres de shell, URL só `https://` (ou `http://` para localhost), sem credenciais embutidas, chaves/cabeçalhos válidos, ambiente e agentes.
- **Handshake real** (`Testar`): `initialize` → `notifications/initialized` → `tools/list`, `resources/list`, `prompts/list` conforme as capacidades declaradas; stdio por processo com timeout (20 s) e encerramento garantido; HTTP via `curl` com a configuração por stdin (cabeçalhos não aparecem no `ps`), sessão `Mcp-Session-Id` reenviada, respostas JSON ou SSE, erro claro para 401/403. Logs sanitizados (segredos e padrões `Bearer`/`token=`/`key=` mascarados).
- **Matriz MCP × agente × ambiente × escopo**: chips por agente em cada servidor; só Claude e Codex têm sincronização automática, os demais ficam marcados "manual".
- **Importação** de `~/.claude.json` (global e por projeto) e `~/.codex/config.toml` (`[mcp_servers.*]`): leitura sem alterar, prévia com **somente nomes** de variáveis/cabeçalhos, deduplicação por comando/URL (autoriza o agente de origem no existente), todos os valores vão ao cofre; SSE legado e itens não representáveis (`bearer_token_env_var`) são sinalizados e **não** importados.
- **Sincronização reversível** para Claude (JSON) e Codex (TOML): prévia (adicionar/atualizar/ignorar + motivo), aviso de que segredos serão gravados no arquivo do cliente, **backup antes**, escrita atômica preservando permissões, validação do TOML resultante, edição textual só das tabelas do servidor (comentários e o resto ficam byte a byte), **restauração** (arquivo recém-criado é removido).
- **Catálogo sugerido**: GitHub, Supabase, Figma (servidor local do Dev Mode), Playwright, Context7, com requisitos e limites explícitos.
- **Remote SSH**: servidores de host remoto são cadastrados em separado; teste/sincronização remotos retornam "não suportado" (nunca misturamos executáveis/paths locais com remotos).

## 3. Testes executados

- Rust: `cargo test --lib` → **147 passam** (12 novos do MCP Hub: validação, cofre sem vazamento, sanitização, **handshake stdio real** contra servidor Node falso incl. timeout/saída precoce/segredos mascarados, **handshake HTTP real** contra servidor TCP falso com sessão + SSE + 401, leitura/prévia sem vazar valores, importação com dedupe, sincronização Claude e Codex com backup/restauração byte a byte, remoção de tabelas TOML com nomes entre aspas). `cargo clippy --lib --all-targets -D warnings` e `cargo fmt --check`: limpos.
- Front: Vitest **594 passam** (14 novos da tela), `tsc -b`, `eslint --max-warnings 0` e `vite build` ok.
- QA visual: tela verificada no Brave headless com IPC simulado (capturas `scratchpad/qa/mcp-*.png`).

## 4. NÃO validado / limitações (sem declarar como pronto)

- **Nenhum servidor MCP de terceiros real foi testado** (GitHub, Supabase, Figma, Playwright, Context7): exige rede/contas/Node. Os endereços do catálogo vêm da documentação pública dos projetos e podem mudar; a compatibilidade real só aparece ao usar "Testar".
- **OAuth de MCP não implementado** (Supabase/Figma remotos usam OAuth): o Hub aceita cabeçalho/token; o fluxo OAuth fica com o cliente ou próximo ciclo.
- **SSE legado** não é suportado. **Teste/sincronização remota (SSH)** não existem.
- **Sincronização nunca foi executada nos arquivos reais do usuário** nesta sessão (só em diretórios temporários). O Claude Code reescreve `~/.claude.json` com frequência: feche-o antes de sincronizar (a UI avisa). Os segredos são gravados em texto no arquivo do cliente — é como esses clientes leem a configuração.
- Outros agentes (Gemini, Copilot, Cursor, Kiro, Antigravity, Grok…) só ficam na matriz como "manual": sem adaptador de configuração verificado, nada é escrito neles.
- Não executado: app nativo (Tauri) com o cofre real do macOS, Windows, Linux.

## 5. Mapa do restante do prompt (não implementado nesta rodada)

| Bloco | Situação |
|---|---|
| Canvas central, múltiplos painéis, minimapa, persistência | **Parcial**: existe; múltiplos Canvas por projeto e restauração "sem declarar processos mortos como ativos" não foram auditados em execução |
| Orquestração universal / supervisor / decomposição de tarefas | **Não implementado** (há só o barramento básico de mensagens e o painel de agentes) |
| AgentAdapter formal (capacidades, retomada, cancelamento, métricas) | **Parcial**: 3 adaptadores estruturados + 5 headless; contrato único ainda não extraído |
| Tarefas Kanban com critérios/validação por evidência, memória compartilhada versionada | **Não implementado** (existem nós de tarefas/notas simples) |
| Concorrência: detecção de conflitos, checkpoints, revisão cruzada | **Não implementado** (worktrees existem; checkpoints e conflitos não) |
| Navegador integrado com console/DevTools/screenshot para agentes | **Parcial**: nó de navegador em janela própria; sem captura/console para agentes |
| Voz/imagens/screenshots, Configurações › Voz e Mídia, TTS | **Parcial**: ditado com consentimento e anexos de arquivo; **sem** gravação de áudio, captura de tela, colar imagem, TTS, push-to-talk, página de configurações |
| Remote SSH / Git no Canvas com indicação local×remoto | **Parcial** (SSH e Git existem; indicador no Canvas não auditado) |
| Testes E2E multiplataforma | **Não executados** |

## 6. Próximos passos sugeridos (ordem)

1. Integração do MCP Hub com as sessões dos agentes (entregar ao agente só o que a matriz autoriza) e OAuth MCP.
2. Voz e Mídia: colar/arrastar imagem, captura de tela por API do SO, gravação de áudio + transcrição, página de configurações.
3. Contrato `AgentAdapter` único + supervisor mínimo (plano editável → tarefas → atribuição manual) sobre o barramento existente.
4. Checkpoints/conflitos/revisão cruzada sobre worktrees.

---

# Rodada 2 — validação nativa e integração do MCP Hub com as sessões dos agentes

Data: 2026-10-27. Sem commit/push. Nenhuma configuração real do Claude/Codex foi alterada; nenhuma credencial real foi usada.

## A. Validação nativa (antes de integrar)

Executada com `cargo test --lib native_ -- --ignored --test-threads=1` (segredos **fictícios**, diretórios temporários, `CACTOS_MCP_HOME` isolando `~/.claude.json` e `~/.codex/config.toml`):

| Item | Resultado |
|---|---|
| Cofre real do macOS (Keychain): gravar, sobrescrever, ler, apagar | **OK** |
| Fluxo completo com runtime Tauri de teste (`app_data_dir`, identificador/serviço do cofre) + cofre real: cadastro → arquivo sem segredo → teste stdio com segredo do cofre (log mascarado) → importação (valores vão ao cofre) → sincronização Claude e Codex → restauração byte a byte → remoção apaga o cofre | **OK** |
| CLI real do Codex entende os overrides gerados (`codex mcp get … -c …`, somente leitura) | **OK** (stdio, env, URL, `http_headers`, `bearer_token_env_var`) |

**Não validado:** interação pela janela nativa (clicar na UI do app empacotado), Windows e Linux, e o Credential Manager/Secret Service. O `CACTOS_MCP_HOME` também permite validar a sincronização pela UI do app sem tocar nas configs reais (abrir o app com essa variável apontando para uma pasta de teste).

## B. Integração com as sessões dos agentes

- **Arquitetura extensível** (`mcp_inject.rs`): trait `AgentMcpAdapter` + registro `ADAPTERS`. Novo agente = implementar o trait. Hoje: **Claude Code** (`--mcp-config <arquivo 0600>`, sem `--strict-mcp-config`, então os MCPs do próprio Claude continuam valendo) e **Codex** (`-c mcp_servers.<nome>.*`). Os flags foram conferidos em `--help`; Gemini, Copilot, Cursor, Kiro, Grok e Antigravity **não têm mecanismo por sessão** nas versões instaladas (Copilot/Grok/Gemini só gerenciam MCP em config persistente) e continuam "manual", com o motivo exibido.
- **Seleção antes do adaptador:** MCP ativo + autorizado para o agente + ambiente local + escopo do projeto ativo + (em sessão somente leitura) marcado "Permitir em sessões somente leitura" (novo campo, padrão desligado). Projeto em host SSH: nada é entregue (motivo mostrado). Servidor de outro projeto/ambiente fica fora do escopo e só aparece no diagnóstico.
- **Segredos:** nunca na linha digitada no terminal. Claude: valores resolvidos do cofre vão para um arquivo temporário 0600 (limpeza automática após 12 h). Codex: stdio com segredo é **recusado** (iria em argv); HTTP com token Bearer só no chat, por variável de ambiente do processo + `bearer_token_env_var`; outros cabeçalhos secretos recusados.
- **Onde entra:** chat (início e retomada, Rust), abas de terminal de agente e nós de agente do Canvas (TS → `mcp_hub_prepare_session`; os argumentos vão **no fim** da linha). Falha do Hub nunca impede o agente de abrir. O usuário vê um aviso ("MCPs disponibilizados…/Não disponibilizado…") no chat e numa faixa dispensável no terminal.
- **UI:** matriz com "manual" derivado do backend, seção "Entrega nas sessões dos agentes" (pré-visualização por agente e por permissão), interruptor de somente leitura, **logos** (GitHub, Figma, Supabase licenciados; ícone genérico do MCP para Playwright/Context7; `NOTICE.txt` atualizado).

## C. Testes

- Rust `cargo test --lib`: **154 passam** + 3 nativos (`--ignored`). `clippy --all-targets -D warnings` e `fmt --check` limpos.
- Front: Vitest **606 passam**, `tsc`, `eslint`, `vite build` ok.

## D. Limitações / pendências (sem maquiagem)

- **Nenhuma sessão real de agente foi executada** com MCP (consumiria conta paga). O formato do Claude (`{"mcpServers":…}` em `--mcp-config`) segue a documentação, mas não foi exercitado contra uma sessão real; o do Codex foi validado com a CLI real. Recomendo um teste manual curto com um MCP local e `/mcp` no agente.
- `--mcp-config` do Claude é variádico: a ordem dos argumentos é coberta por teste, mas dependente do parser da CLI.
- Entrega a **hosts SSH não existe** (nem o arquivo temporário nem as variáveis iriam ao host remoto).
- Codex em **terminal** não recebe MCPs com segredo; use o chat ou sincronize com o `config.toml`.
- O nó de agente do Canvas e a aba de terminal compartilham a lógica, mas só a aba tem teste de componente; o nó (`PtyNode`) foi coberto apenas por `tsc`/revisão.
- Não há revogação do arquivo temporário ao fim da sessão (só limpeza por idade).

---

# Rodada 3 — correções do MCP, Voz e Mídia, Checkpoints e controle de conflitos

Data: 2026-10-27. Sem commit/push. Nenhuma conta paga nem credencial real usada (só segredos fictícios, servidores MCP locais falsos e CLIs em modo somente leitura).

## A. Correções da integração MCP (feitas antes de qualquer funcionalidade nova)

| Item pedido | O que foi feito | Verificação |
|---|---|---|
| Limpeza dos temporários ao encerrar sessões | `SessionFiles` apaga o arquivo ao ser descartado: fim do processo do agente (chat), erro em qualquer ponto do caminho, ou **lease** liberado pelo terminal/painel do Canvas (`mcp_hub_release_session`) quando o PTY termina ou a aba/painel fecha. Na partida do app apaga arquivos de execuções anteriores (>1 min); rede de segurança de 2 h. Diretório `mcp-sessions` 0700, arquivos 0600 | testes Rust (descartar, erro no caminho, lease idempotente, ids inválidos, partida) + testes de TerminalTab e PtyNode |
| Tratamento seguro de credenciais | variáveis que injetam código (`LD_PRELOAD`, `DYLD_*`, `LD_LIBRARY_PATH`) recusadas; segredos só no cofre, em arquivo 0600 (Claude) ou variável de ambiente do processo (Codex Bearer); nunca em argv/linha digitada | testes (argv sem segredo; arquivo 0600) |
| Permissões por agente | matriz agente × servidor × sandbox × entrega testada (claude/codex recebem só o autorizado; gemini e outros sem adaptador nunca recebem; somente leitura bloqueia) | `matriz_de_permissoes_por_agente…` |
| Entrega no Canvas validada | testes do `PtyNode`: linha com `--mcp-config` no fim, sem segredo, lease liberado ao encerrar/remover, SSH sem entrega | `canvas-components.test.tsx` |
| Testes com servidores MCP locais | o arquivo/overrides **entregues** iniciam servidores reais: stdio (Node falso, segredo chega ao processo e é mascarado) e HTTP (servidor TCP falso exigindo `Authorization`); Codex reconstruído a partir dos `-c` e token por variável de ambiente | `integracao_claude_…` e `integracao_codex_…` |

## B. Voz e Mídia

**Implementado**
- **Configurações → Voz e Mídia**: microfone (liga/desliga, permissão com atalho para os ajustes do sistema, dispositivo de entrada, push-to-talk, teste de 3 s com nível e reprodução sem gravar em disco), transcrição (motor automático/local/WebView, idioma, motor local whisper.cpp com detecção, escolha de modelo e teste real de 4 s, envio automático desligado por padrão, manter gravações), anexos (onde guardar: app ou `.cactos/media`, tamanho, formatos, uso de disco, apagar tudo com confirmação, quais agentes aceitam imagem), capturas (modo padrão, permissão, teste) e privacidade.
- **Chat**: mensagem de voz (grava WAV 16 kHz → transcreve localmente → texto para revisar → envia), colar imagem (Cmd/Ctrl+V), arrastar e soltar (HTML5 e evento nativo do Tauri), seletor de imagens, captura de tela (região/janela/tela inteira), miniaturas, prévia ampliada com **Salvar como…**, remover (apaga o arquivo), limite de 10 imagens, imagens voltam se o envio falhar.
- **Segurança**: tipo do arquivo vem da **assinatura** (um script renomeado para `.png` é recusado); só arquivos das pastas de mídia são pré-visualizados/exportados/apagados/enviados a agentes (`..` e links simbólicos testados); arquivos 0600, pasta 0700.
- **Entrega a agentes conforme a capacidade real**: Codex por `--image` (flag verificada em `--help`; posicionada antes das flags por ser variádica), Claude por caminho no prompt, Gemini por `@caminho`; **as outras CLIs recusam** (botão de enviar bloqueado com o motivo e backend recusa). Nenhum agente recebe áudio.
- **Canvas**: item "Captura de tela" no menu, colar imagem no quadro, painel de anexo com **Salvar cópia…** e **Enviar caminho a <agente>** (digita o caminho no terminal do agente em execução).
- **Plataforma**: `NSMicrophoneUsageDescription` embutido no binário (conferido), `Entitlements.plist` com `audio-input`, CSP `media-src` para reproduzir o áudio.

**Validado**: 730 testes de front-end; Rust: 185 passam + 4 nativos (`--ignored`): Keychain real, fluxo MCP, **`screencapture` real do macOS gerou um PNG válido** (arquivo apagado ao fim) e a CLI real do Codex.

**Não validado / limites**
- **Nenhum motor de transcrição está instalado nesta máquina** (sem `whisper-cli`): a cadeia gravar → WAV → `media_transcribe` foi testada com um motor falso que confere os argumentos reais (`-m -f -l -nt -np`), não com um modelo de verdade. O ditado do WebView depende de `SpeechRecognition` existir no WKWebView (não confirmado no app nativo).
- Gravação real de microfone não foi exercitada no app nativo (precisa de permissão e interação); a captura de áudio foi testada com a API de mídia simulada.
- Windows (região via `ms-screenclip:` + colar) e Linux (grim/gnome-screenshot/spectacle/scrot/ImageMagick) têm os comandos montados e testados como texto, **não executados**.
- Claude e Gemini leem imagem por caminho/`@caminho`; o que o modelo da conta faz com isso não foi exercitado (sem sessão real).
- Áudio gravado não é enviado a nenhum agente (CLIs de código não aceitam); sempre vira texto. TTS (leitura em voz) **não implementado**.
- Prévia de imagens de agentes ao receber arquivos: não implementada; só os anexos do usuário.

## C. Checkpoints e controle de conflitos

**Implementado** (`checkpoints.rs`, 13 testes com Git real)
- Checkpoint = snapshot da árvore de trabalho (rastreados + novos, respeitando `.gitignore`) gravado com **índice temporário**, referenciado em `refs/cactos/checkpoints/*`. **Não altera** HEAD, branches, log, índice nem arquivos (testado, inclusive com arquivos em stage). Arquivos >25 MB ficam de fora e são avisados. Idêntico ao último = não duplica.
- Listar, **comparar** com o estado atual (modificado/criado depois/removido), conteúdo original e diff por arquivo, **restaurar** (tudo ou arquivos escolhidos; remover os criados depois é opt-in) — sempre criando antes um checkpoint "Antes de restaurar", então restaurar é desfazível —, excluir, podar. Caminhos `..`, absolutos e `.git` recusados.
- **Conflitos**: `git merge-tree --write-tree` simula o merge de duas branches/worktrees sem tocar em nada e lista os arquivos em conflito; `checkpoint_overlap` cruza os arquivos alterados desde dois pontos.
- **Checkpoint automático** antes de sessões que podem escrever (chat em "escrita no projeto", abas de terminal de agente e painéis de agente do Canvas), desligável, nunca impede o agente de abrir, com aviso no chat/terminal.
- **Editor**: salvar passa o conteúdo visto por último e o backend **recusa se o disco mudou** (agente ou outro programa). Opções: Comparar (disco × edição), Recarregar, Sobrescrever mesmo assim (confirmação destrutiva + checkpoint antes) ou Manter edição (continua protegido). Antes, "Manter edição" permitia sobrescrever em silêncio.
- **Canvas**: novo painel **Checkpoints** (mesmo componente), indisponível em SSH com o motivo.

**Limites**
- Exige Git e o projeto na **raiz do repositório**; sem Git ou em SSH, nada é criado e o motivo é mostrado.
- Agentes são processos externos que escrevem direto no disco: a proteção contra sobrescrita é **detecção + checkpoint + isolamento por worktree**, não um bloqueio de escrita do agente. A trava de gravação existe no **editor da IDE**; `agent_write_file` não foi alterado.
- O isolamento automático de tarefas em worktrees (criar worktree/branch por tarefa e verificar conflitos no merge) tem as peças prontas (`git_create_worktree`, `git_merge_conflicts`), mas **não está ligado a um fluxo de tarefas** porque o orquestrador ainda não existe.

## D. Ainda NÃO implementado (próximas etapas, nesta ordem sugerida)

1. **Orquestração universal**: contrato único de agente com capacidades, supervisor (decompor objetivo em tarefas editáveis usando o agente que o usuário escolher), tarefas com dependências e atribuição manual/automática, memória compartilhada versionada, equipes salvas, painéis por sessão, histórico persistente e eventos em tempo real sobre o barramento existente.
2. **Revisão cruzada e testes**: revisor escolhido pelo usuário, execução de testes com evidências (executados/aprovados/reprovados/ignorados), ciclo de correção, relatório; tarefa só conclui com critérios verificados.
3. **Navegador integrado no Canvas**: hoje o nó de navegador abre uma janela nativa própria; faltam abas, modo responsivo, console, captura e compartilhamento autorizado com agentes.
4. **Canvas como centro de comando**: painéis de histórico/execuções/resultados de testes e múltiplos Canvas por projeto (a sidebar já mostra mais de um Canvas; a restauração de estado ao reabrir não foi auditada em execução).
5. Interação real pela janela nativa (clicar na UI do app empacotado), Windows e Linux.


---

# Etapa 2 — Orquestração universal multiagente

## E. Implementado

**Backend (Rust)** — `migrations/0022_orchestration.sql`, `orch_model.rs` (regras puras), `orch_store.rs` (SQLite), `orch_engine.rs` (motor), `orch_commands.rs` (comandos Tauri + runner de produção)
- **Contrato universal de agente** (`AgentRunner` + `describe_agent`): capacidades reais por agente (headless, eventos estruturados, retomar, cancelar, **pausar = indisponível para todos**, imagens, MCP por sessão, escrita). Agente sem modo headless verificado (inclui agentes personalizados) **não é orquestrável** e a interface diz por quê. Nenhum nome de agente é embutido no motor: Claude, Codex, Gemini e as 5 CLIs headless entram pelo mesmo contrato.
- **Tarefas** com os 8 estados pedidos (pendente, planejada, em execução, bloqueada, em revisão, concluída, falhou, cancelada), prioridade, responsável (livre, reatribuível), dependências (sem ciclos), arquivos reivindicados, modo (leitura / escrita), isolamento (pasta do projeto / worktree Git), critérios de aceite e tentativas. Transições validadas; **só a tarefa em revisão com todos os critérios atendidos COM EVIDÊNCIA e sem conflitos pode ser concluída** — o agente dizer "terminei" leva a *Em revisão*, nunca a *Concluída*.
- **Execução simultânea sem teto de 3**: limites configuráveis por projeto (padrão 4 no total, 2 por agente; máx. 16/8). Várias sessões do mesmo agente e de agentes diferentes em paralelo. Despacho automático opcional (desligado por padrão) respeita limites, aprovações e conflitos.
- **Supervisor**: o usuário escolhe QUEM planeja; o agente roda em somente leitura e devolve JSON; o plano é **validado** (ciclos, dependências, modo, comandos perigosos descartados com aviso, ≤40 tarefas) e vira um **rascunho editável** — nada é criado/executado antes de o usuário revisar, escolher responsáveis/isolamento e aceitar.
- **Comunicação entre agentes**: o resultado de cada tarefa vira memória compartilhada e é repassado às dependentes (orçamento de 24k caracteres, só o relevante); mensagens do usuário/supervisor são entregues uma única vez no próximo início/retomada; tudo registrado em eventos.
- **Memória compartilhada** versionada por projeto (objetivo, decisão, convenção, arquitetura, resultado, nota), fixar, arquivar (versões preservadas), seleção por relevância dentro de orçamento.
- **Equipes** globais e reutilizáveis: integrantes com responsabilidade em **texto livre**; o mesmo agente pode ter várias; nada é fixo por agente.
- **Segurança**: escrita no projeto passa pela aprovação existente (tarefa fica *Bloqueada* com a solicitação; só inicia após aprovar); `danger-full-access` recusado; Gemini só leitura; checkpoint automático antes de tarefas na pasta do projeto; **recusa de início quando outra tarefa em execução reivindica os mesmos arquivos na mesma árvore** (registrado como `conflict.risk`; usuário pode assumir o risco); **worktree isolado** por tarefa, commit na branch isolada, detecção de conflitos por simulação de merge, **integração só com confirmação, árvore limpa e sem conflitos** (checkpoint antes); remover worktree só do que a orquestração criou.
- **Verificação**: critérios por comando são executados pela Cactos (sem shell, lista de programas proibidos, limite de 10 min) e guardam saída/código de saída como evidência; critérios manuais só por aprovação do usuário (com registro). Comando nunca roda sozinho.
- **Revisão**: o usuário escolhe o revisor (qualquer agente orquestrável); roda somente leitura no worktree da tarefa revisada e recebe o resultado e os arquivos alterados.
- **Confiabilidade**: ciclo de fundo (2 s) reconcilia sessões reais; sessão que sumiu/app reiniciado → tarefa *Falhou* com o motivo e sessão registrada para retomar; falha ao iniciar não deixa tarefa "em execução" fantasma; histórico de eventos persistente e só com fatos.
- **Relatório consolidado** apenas com fatos; texto escrito por agente aparece marcado como "informado pelo agente".

**Interface** — `lib/orchestrator.ts`, `components/orchestrator/{TasksPanel,SupervisorPanel,MemoryPanel}.tsx`, `canvas/nodes/OrchestrationNodes.tsx`
- Três novos painéis no Canvas (menu "Adicionar painel"): **Supervisor** (Plano, Agentes com capacidades e carga atual, Equipes, Opções/limites, Atividade, Relatório; barra de progresso), **Gerenciador de tarefas** (Lista, Kanban por status, Dependências em etapas; detalhe com critérios + evidências, histórico, ações: iniciar/retomar, cancelar, replanejar, reatribuir, concluir, pedir revisão, integrar, remover worktree, excluir, enviar mensagem, aprovar escrita) e **Memória do projeto** (editar = nova versão, histórico de versões, arquivar). Atualização em tempo real pelo evento `orch-changed`. Indisponíveis em SSH / sem projeto, com o motivo.

## F. Testes e resultados desta etapa
- Rust: **232 passando** (+47 desta etapa: 16 modelo, 9 persistência, 19 motor com Git real, 3 runner/sessões) + 4 nativos ignorados já existentes; `cargo fmt --check` e `clippy -D warnings` limpos.
- **Agentes falsos**: todos os testes do motor usam `FakeRunner` (`orch_engine::fake`, compilado só em teste, documentado no cabeçalho). Nenhum agente real foi executado, nenhuma conta paga usada, nenhuma credencial lida.
- Cobertos: contrato/capacidades; validações de início; encadeamento por dependências com contexto; falha que bloqueia dependentes e desbloqueio; execução simultânea e limites; fila com despacho automático; cancelamento; falha e retomada da mesma sessão; aprovação de escrita; sobreposição de arquivos (recusa, isolamento, forçar); worktree real (isolamento, commit, integração, conflito recusado sem alterar nada, árvore suja, remoção); revisão cruzada entre fornecedores; mensagens entregues uma vez; recuperação após reinício; planejador válido/inválido/falho; comando de verificação (evidência, falha, destrutivo recusado, sem shell); eventos fiéis.
- Front: Vitest **108 arquivos / 747 testes** passando (+17); `tsc -b`, `eslint --max-warnings 0` e `vite build` limpos. Também corrigi `resolveAuth` (erros não tratados em `CustomAgents.test`).

## G. Limitações honestas desta etapa
- **Nenhum agente real foi orquestrado de ponta a ponta** (exigiria contas/credenciais, proibido sem autorização). O runner de produção reaproveita `start_agent_runtime`/`resume_agent_runtime` (já testados) e foi testado só nas partes sem processo (leitura de sessão, texto final, cancelamento); o fluxo com CLIs reais está pendente de um teste manual seu.
- **Texto final do agente** é extraído por melhor esforço do histórico (`result`/último texto); o formato varia por CLI. Pode vir vazio — a tarefa avisa isso.
- **Pausar** não existe em nenhuma CLI suportada: só Cancelar (e retomar a sessão quando o agente permite).
- Projetos **SSH** não são orquestrados. Worktree exige Git na raiz e ao menos um commit.
- Em tarefas que escrevem num worktree, a aprovação de escrita é pedida para o diretório do worktree (cada aprovação é por caminho).
- Interface **não foi exercitada na janela nativa** (só Vitest/jsdom); sem captura visual desta etapa. Painel individual por sessão de agente (terminal ao vivo dentro da tarefa) **não implementado**: a tarefa mostra status, histórico e resultado, e a sessão continua no histórico do chat.
- Atribuição automática: existe o ranking explicável no backend (`orch_task_suggest`), mas **a interface ainda não o expõe** e a opção `autoAssign` ainda não tem efeito.
- Teste de carga com muitos agentes simultâneos reais não foi feito (apenas com agentes falsos).

## H. Pendências
Revisão cruzada com execução de testes e ciclo de correção (etapa 4), navegador integrado, Canvas como centro de comando/múltiplos Canvas, interface do ranking de sugestão, painel ao vivo por sessão, validação em Windows/Linux, TTS.
