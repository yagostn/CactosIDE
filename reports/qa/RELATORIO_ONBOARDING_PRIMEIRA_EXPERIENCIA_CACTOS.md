# Primeira experiência da Cactos IDE — splash, onboarding, login, personalização e Home

Data: 26/10/2026 · Escopo: `apps/desktop`. Sem commit, push, deploy, migração remota, agente real, SSH real ou alteração de produção. Cactos Mobile não foi tocado.

## 1. Inventário (antes)
| Item | Situação encontrada |
|---|---|
| Splash | Inexistente: `#root` vazio até o React montar; janela sem `backgroundColor` (risco de flash) |
| Onboarding | `OnboardingDialog` (modal dentro do `App`), 5 etapas: boas-vindas, **termos e privacidade**, conta, importação do VS Code, três modos. Estado em `cactos-ide.onboarding.v1` |
| Autenticação | `AuthGate` envolvia o `App` e rodava **antes** do onboarding (ordem invertida em relação ao pedido). E-mail/senha, Google/GitHub por callback local (`start_oauth_callback`), sessão no keyring |
| Home | Aba `home` dentro do workspace (com sidebars e painéis); sem estado "nenhum projeto aberto" |
| Detecção | `detect_environment` (agentes `claude/codex/gemini`, `git`, `gh`, status ativo/ignorado/configurar), `configure_environment_item` (caminho manual), `github_auth_status` (exige projeto) |
| Backlog | Task Hub: provedores `github/trello/notion/linear/jira` via API autenticada |

## 2. Fluxo novo (depois)
```
StartupGate (runtime) → OnboardingGate (5 etapas) → AuthGate (login) → PersonalizationGate → App
                                                                              └─ Home sem projeto (sem sidebars) → workspace completo
```
Máquina de fases pura em `startup/startup-state.ts` (`resolveStartupPhase`): `onboarding → auth → personalization → workspace`, estado versionado `cactos-ide.startup.v2` com migração do v1 (quem já concluiu o onboarding antigo não o repete nem refaz a personalização). Uma única fonte de verdade evita redirecionamentos encadeados e telas piscando.

- **Reabertura autenticada:** vai direto ao app. **Sem sessão:** login, mantendo preferências. **Sem projeto:** Home. **Com projeto recente:** reabre apenas se "Reabrir o projeto mais recente" estiver ligado (etapa 5; padrão ligado).
- **Rever:** Configurações → Geral → "Rever introdução" / "Personalizar IDE" (desabilitado com arquivos não salvos, porque os assistentes ocupam a tela).

## 3. Entregas por requisito
| Requisito | Estado |
|---|---|
| Splash imediata (HTML inline no `index.html`, `backgroundColor` da janela, logo com respiração, indicador indeterminado, sem percentuais, `prefers-reduced-motion`, transição 220 ms) | IMPLEMENTADO E TESTADO (testes + navegador); **janela nativa NÃO VALIDADA** |
| Etapas de carregamento reais: "Inicializando ambiente" (runtime), "Validando a sessão", "Carregando interface" | IMPLEMENTADO E TESTADO |
| Timeout (15 s), erro recuperável: `Tentar novamente`, `Ver detalhes` (diagnóstico sem segredos) | IMPLEMENTADO E TESTADO |
| Instrumentação do WebView em branco (`on_page_load` started/finished + marcos `html-parsed`, `react-mounted`, `runtime-ready`, `startup-ready` via `log_frontend_boot`) | IMPLEMENTADO E TESTADO (Rust); **não observado em janela real** |
| Onboarding em 5 etapas: progresso `n de 5`, Voltar/Continuar/Pular (só 2–4), foco no título, passo persistido | IMPLEMENTADO E TESTADO |
| Etapa 1: Canvas/Terminal/Chat, SO/shell reais, privacidade, aceite de termos e privacidade (preservado do fluxo antigo) | IMPLEMENTADO E TESTADO |
| Etapa 2: agentes reais (adapters existentes) com caminho, versão, "Detectado", "Autenticação não verificada", habilitar/desabilitar no backend de ambiente existente, redetectar, instruções oficiais, caminho manual | IMPLEMENTADO E TESTADO; agente real **não executado** (por regra) |
| Etapa 3: Git local (versão, identidade global), `gh` instalado/autenticado, avatar só após "usar existente" | IMPLEMENTADO E TESTADO; OAuth GitHub só como **intenção** (efetiva após login) |
| Etapa 4: conectores do Task Hub implementados (GitHub, Trello, Notion, Linear, Jira), estados Conectado/Disponível/Precisa de autorização/Não suportado, host padrão local/SSH sem abrir conexão | IMPLEMENTADO E TESTADO; estados "Conectado/Disponível" só com sessão e API (**não testados contra API real**) |
| Etapa 5: revisão com Editar, pendências sem bloquear, conclusão idempotente, importação do VS Code opcional | IMPLEMENTADO E TESTADO |
| Login/cadastro após o onboarding (tela dedicada, mesma API da landing, Google/GitHub, recuperação, links de termos) | IMPLEMENTADO (reutiliza o `AuthGate` existente + splash + rodapé legal); **login real NÃO TESTADO** (sem API) |
| OAuth desktop via navegador do sistema, `state`, callback local | PRESERVADO (código existente, testes existentes); não alterado |
| Vinculação pós-login das integrações pendentes | PARCIAL: a intenção é salva e aparece na Home como "Configuração pendente" com atalho para Configurações; a autorização continua manual (consentimento) |
| Personalização pós-login (aparência, editor, terminal, Git/GitHub, agentes) com prévia, retomável, pulável, salva a cada alteração | IMPLEMENTADO E TESTADO |
| Shell do terminal / agente padrão para Chat e Canvas | **INDISPONÍVEL** (backend não suporta): a UI diz "Indisponível" e não salva nada |
| Home sem projeto, sem sidebars/painéis/launcher; Abrir pasta, Clonar, Criar, SSH; recentes com owner avatar e branch; erros claros; nada automático | IMPLEMENTADO E TESTADO |
| Fechar projeto → volta à Home sem destruir abas/terminais/arquivos | IMPLEMENTADO E TESTADO (navegador); menu do projeto e menu de comandos |
| Windows/Linux | **NÃO VALIDADO** (só macOS, e sem janela real) |

## 4. Validação
| Verificação | Resultado |
|---|---|
| `tsc -b`, `eslint --max-warnings 0`, build de produção | passaram |
| Vitest | **249 testes, 52 arquivos** (antes: 220/47 no início da tarefa; 194 na Etapa 2) — 1 teste (`FileExplorer`) estourou o timeout uma vez sob carga de CPU durante a build; passou isolado e em nova execução completa |
| `cargo test` | **94** (antes 92): `setup_git_status`, filtro de marcos de boot |
| `cargo check`, clippy `-D warnings`, `cargo fmt --check`, `git diff --check` | passaram |
| QA visual (Brave headless + CDP, **IPC simulado, não é E2E Tauri**) | fluxo completo splash → 5 etapas → personalização → workspace; Home com 0 elementos de navegação visíveis; abrir/fechar projeto; login. Capturas em `assets/onboarding/` |

Novos testes: `startup-state` (6), `FirstRunFlow` (8), `StartupGate` (4), `startup-gates` (5), `PersonalizationWizard` (6), `EmptyWorkspaceHome` (5), `setup-service` (2), `installed-fonts` (2). O teste antigo do `OnboardingDialog` (aceites independentes) foi coberto pelo novo teste do fluxo.

## 5. WebView em branco
A sessão do macOS continua **bloqueada** (`CGSSessionScreenIsLocked = true`), a causa já diagnosticada em `REDESIGN_PAINEL_DIREITO_STATUS_BAR.md` §8.1. Por isso **nenhum E2E em Tauri real foi executado** e não declaro aprovação de splash/onboarding nativos. Mitigações implementadas: splash HTML que pinta antes do bundle, `backgroundColor` da janela e logs de carregamento (`cactos::boot`) para diagnosticar a próxima execução em sessão desbloqueada.

## 6. Arquivos
Novos: `src/startup/**` (estado, store, gates, splash, boot-log, setup-service, `onboarding/*`, `personalization/*`, `home/*`, `startup.css`, testes), `src/lib/installed-fonts.ts` (+teste). Alterados: `main.tsx`, `index.html`, `App.tsx` (Home vazia, fechar projeto, restauração por preferência, remoção do modal antigo), `AuthGate.tsx` (splash, drag region, rodapé legal), `lib/runtime.ts` (init único), `projects/{ProjectTree,AddProjectDialog}.tsx`, `layout/Sidebar.tsx`, `settings/{SettingsCategories,catalog,preferences}`, `src-tauri/{lib.rs,tauri.conf.json}`. Removido com backup em `reports/qa/legacy-backup-onboarding/`: `OnboardingDialog.tsx` e seu teste (`HomeView.tsx` copiado, mas mantido).

## 7. Pendências e riscos
1. Rodar tudo em Tauri real com sessão desbloqueada (splash, `pwd`, diálogos nativos, reinício).
2. Testar login/cadastro/OAuth e Task Hub contra uma API de QA; só os contratos foram exercitados por testes.
3. Pós-login automático das integrações pendentes: hoje é guiado (Home → Configurações), não automático, por consentimento.
4. (Resolvido) Fontes Geist agora são locais em `public/fonts/` (woff2 variável, licença OFL, copiadas do pacote do Next já presente na máquina) e o `index.html` não consulta mais o Google Fonts; a CSP não precisou mudar. Não conferido em janela real.
5. Rever o assistente/personalização substitui a tela inteira; arquivos não salvos desabilitam o botão.
6. Windows/Linux sem validação.
