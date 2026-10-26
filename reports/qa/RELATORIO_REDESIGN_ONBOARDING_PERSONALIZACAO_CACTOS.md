# Redesign de onboarding e personalização — Cactos IDE

Data: 2026-10-26. Escopo: `apps/desktop` (front-end `src/startup`, `src/components/settings`; Rust `agent_detection.rs`).
Testes: Vitest/cargo com IPC simulado. **Nenhum teste nativo Tauri nem OAuth real foi executado** (sessão macOS bloqueada para captura; sem credenciais de app OAuth).

## 1. Auditoria: passo atual → decisão

| Passo (antes) | Dado capturado | Repetição | Decisão |
|---|---|---|---|
| Boas-vindas direto no formulário | aceite de termos | sem apresentação de marca | **Nova apresentação** antes (fase `presentation`) |
| Agentes (onboarding) | habilitar/ignorar (SQLite `environment_items`) | reaparecia na personalização | Só no onboarding; personalização mostra **resumo** |
| Git/GitHub (onboarding) | intenção `connect/existing/later` | reaparecia na personalização | Só no onboarding; resumo na personalização |
| Integrações + **Host padrão** | intenção por conector + `host` | host nunca era usado para abrir conexão | **Host removido** (estado, UI, revisão, testes). Local é sempre o início |
| Revisão | — | — | Sem linha de host |
| Personalização (Aparência/Editor/Terminal/**Git**/**Agentes**) | preferências | Git e Agentes duplicados | **Aparência → Editor → Terminal → Importar VS Code → Resumo** |

Migração: `onboarding.presentedAt` novo. Quem já concluiu (ou iniciou) o onboarding recebe `presentedAt` migrado e **não vê a apresentação**; `host` salvo é ignorado ao ler. "Rever introdução" abre direto o fluxo.

## 2. Entregue

- **Apresentação de marca** (`BrandPresentation`): logo original (`/brand/cactos-mark-green.png`), nome, subtítulo, "Começar configuração" e "Pular apresentação", animação discreta com `prefers-reduced-motion`. A splash técnica de carregamento não mudou.
- **Termos/Privacidade**: links vêm de `VITE_CACTOS_TERMS_URL` / `VITE_CACTOS_PRIVACY_URL` (só https). Sem URL: texto "(link não configurado)" + aviso; **não bloqueia** além do aceite. Checkboxes continuam desmarcados. **Pendência: definir as URLs públicas reais.**
- **Ícone do Canvas** agora é fluxo de nós (`Workflow`) na apresentação e no passo de boas-vindas.
- **Agentes**: registro central (`provider-registry.ts`), 7 agentes, ícone (`ProviderIcon`) — logos só para Claude/OpenAI/Gemini já presentes em `public/logos`; demais com iniciais (nenhum logo inventado nem baixado). Estados: Não instalado / Detectado / Habilitado + "Autenticação não verificada" + "Adaptador não suportado" (compatibilidade `detected-only`). Switch otimista com rollback se a gravação falhar. Caminho truncado com tooltip. Instruções oficiais e caminho manual.
- **Detecção rápida** (`detect_agent_cli`, `detectAgentsProgressively`): por agente, concorrência limitada (4), resultados progressivos, cancelamento de varreduras obsoletas, cache de 5 min com "Detectar novamente" (refresh). Só `--version` do executável achado; nenhum agente é iniciado.
- **Importação VS Code granular**: `mapVscodeSettings` mostra antes → depois por item (6 chaves), seleção individual, confirmação, **Desfazer importação**, e matriz de compatibilidade.
- **Personalização**: cartões dos 8 temas (preview), prévia do editor com cores reais (TS/JSON/Python, números de linha) refletindo fonte/tamanho/tab/quebra/ligaduras, resumo final.
- **Titlebar macOS**: área segura dos botões 78 → 92 px para a marca não encostar nos controles.

## 3. Métricas reais de detecção (esta máquina, `cargo test medicao_real -- --nocapture`)

| Estratégia | Tempo |
|---|---|
| `detect_environment` (72 itens, 33 CLIs executadas, **em série**) | **5 620 ms** |
| 7 agentes em paralelo | **780 ms** total (maioria 23–73 ms; `gemini` 780 ms, `cursor-agent` 326 ms) |
| Segunda leitura (cache) | **205 µs** |

Primeiro resultado aparece em ~25 ms (codex/claude). Gargalo identificado: varredura serial do catálogo inteiro com `--version` por CLI; o onboarding não precisa dos outros 65 itens.

## 4. Testes e verificações

- Vitest: **74 arquivos / 397 testes passando** (conferido "Test Files … failed" = 0). Novos: migração/`presentedAt`/sem host, apresentação, detecção progressiva (concorrência, cancelamento, falha isolada, refresh), mapeamento VS Code, tokenizador, 8 temas, 5 etapas sem GitHub/agentes/host, resumo.
- `tsc -b`, `eslint --max-warnings 0`, `vite build`, `cargo test` (115), `cargo fmt --check`, `git diff --check`: OK.
- **`cargo clippy --all-targets -D warnings` FALHA** por 2 erros fora desta mudança: `start_agent_session` e `resume_agent_session` (`src-tauri/src/lib.rs:4768`, `:5180`) passaram a ter 8 parâmetros (`too_many_arguments`), por edição do parâmetro `sandbox` no working tree (trabalho concorrente). Não alterei esse código.

## 5. Não implementado / bloqueios (sem fingir sucesso)

| Item do prompt | Estado | Contrato necessário |
|---|---|---|
| OAuth real do GitHub (PKCE/device flow) | **Não implementado.** O fluxo mantém "intenção" e o estado "Precisa de autorização"; nunca marca Conectado sem confirmação | App OAuth do Cactos (client id), endpoint de callback/deep link no backend `services/api`, armazenamento em cofre (keyring já usado para sessão Cactos) |
| Conectar Trello/Notion/Linear/Jira com retorno automático após login | **Não implementado**; apenas intenção + estado do Task Hub já existente | Credenciais de app por provedor e callbacks no backend |
| Reconectar/Gerenciar/Desconectar por cartão no onboarding | Não feito (continua em Configurações → Integrações) | — |
| Logos oficiais de Cursor/Copilot/Kiro/OpenCode | Iniciais neutras | Permissão/licença das marcas |
| Tema do editor independente do tema da IDE | **Não implementado** (não há preferência nem tema Monaco separado) | Nova preferência + `defineTheme` |
| Atalhos/snippets/temas/extensões do VS Code | **Não suportados** (matriz na UI); extensões só contadas | Host de extensões inexistente no Monaco |
| Escolha de shell no terminal | Mantido "Indisponível" (backend usa o shell do sistema) | Suporte no backend |
| Preview ao vivo "sem salvar até confirmar" | Alterações aplicam e salvam na hora (reversíveis, não há "confirmar") | — |
| Tela "Gerenciar/Trocar conta" do GitHub, perfil verificado | Não feito | OAuth acima |
| E2E nativo Tauri, resize/fullscreen da titlebar, Windows/Linux | **Não executados** | Sessão desbloqueada; ambientes Windows/Linux |
| Capturas QA | Não geradas nesta rodada | Sessão gráfica desbloqueada |

## 6. Próximos passos sugeridos

1. Definir URLs públicas de Termos/Privacidade e client ids OAuth.
2. Implementar OAuth do GitHub no backend + retomada automática após login.
3. Decidir sobre `#[allow(clippy::too_many_arguments)]` ou agrupar parâmetros nos dois comandos de agente (trabalho concorrente).
4. QA nativo com sessão desbloqueada (apresentação, agentes, titlebar).

## 7. Atualização: conexão do GitHub (OAuth)

**Implementado (backend `services/api` + desktop):**
- PKCE S256 + `state` de uso único (10 min) no GitHub; troca do código só no servidor (Client Secret nunca vai ao front/Tauri/logs); tokens cifrados no cofre do Task Hub.
- `POST /api/taskhub/oauth/start` devolve `flowId`; `GET|DELETE /api/taskhub/oauth/flows/:id` informa `pending/connected/failed/cancelled/expired` (só o dono vê). Recusa (`access_denied`) vira `cancelled`.
- Conexão guarda o nome da conta (`account_name`); o desktop mostra avatar (preferência de privacidade respeitada), nome e @usuário.
- UI (`GithubConnectCard`): Conectando, Conectado, Recusado, Expirado, Erro/Tentar novamente, Revogado → Reconectar, Gerenciar conta, Trocar conta, Desconectar (com confirmação). Credenciais ausentes → "Integração ainda não configurada", sem simular sucesso.
- Sem sessão Cactos no onboarding: a intenção `connect` é preservada; após o login o assistente de personalização mostra o cartão para continuar (um clique — o navegador não abre sozinho).

**Testes:** API 64/64 (inclui fluxo completo contra GitHub falso: PKCE, replay, recusa, falha, cancelamento, expiração, isolamento entre usuários); Vitest 75 arquivos / 409 testes; build OK.

**Depende de validação real (não executada):** OAuth App real do GitHub + variáveis `CACTOS_TASKHUB_GITHUB_CLIENT_ID/SECRET/REDIRECT_URI` e `CACTOS_TASKHUB_TOKEN_KEY`; abertura do navegador padrão no Tauri; retorno do callback; revogação real no GitHub (detectada hoje só quando o backend marca a conexão com erro; "Desconectar" remove a conexão no Cactos mas não revoga o token no GitHub); avatar com a CSP do app empacotado.
