# Redesign do onboarding e da primeira experiência — 2026-11-04

Validação em **app Tauri empacotado** (`tauri build --debug`, frontend de produção embutido, `tauri://localhost`, CSP de produção), com
identificador isolado `dev.cactoside.qa.onboarding` e armazenamento limpo. **Não** houve instalação nem substituição do app principal.
Capturas: `reports/qa/assets/onboarding/`. Backup do módulo anterior: `reports/qa/legacy-backup-onboarding-20261104/`.

## Nova estrutura

Apresentação → Login → Configuração inicial (6 etapas) → IDE. Antes era: apresentação → onboarding (5) → login → personalização (5).

| # | Etapa | Conteúdo |
|---|---|---|
| 1 | Boas-vindas | ambiente real (SO, arquitetura, shell), conta Cactos, privacidade, aceite dos documentos **publicados** |
| 2 | Aparência e editor | modo/tema da interface, galeria de temas do editor com prévia real, fonte, tamanho, altura da linha, tabulação, quebra, ligaduras, minimapa |
| 3 | Terminal | galeria em grade (11 temas) + prévia grande, fonte, tamanho, altura da linha, cursor piscante, "Shell detectado: zsh" |
| 4 | Agentes de IA | cards com instalado / autenticação necessária / pronto / erro, verificação de login real, habilitar só por escolha |
| 5 | Conexões | GitHub real (card existente), sessão do `gh`, integrações opcionais |
| 6 | Resumo | Aparência, Terminal, Agentes, Conexões, status, pendências; "Entrar no Cactos IDE" |

## Mudanças pedidas × estado

| Pedido | Estado |
|---|---|
| Cards pretos (`#0B0D0C`), verde só em ação/estado, paleta nova | FEITO (`startup.css`; prévias de editor/terminal mantêm as cores reais) |
| Nova apresentação, sem exemplos/pilares, logo oficial | FEITO; sem `FlowStage` |
| "Pular apresentação" | FEITO: marca como vista e **não** dispensa login nem consentimentos (teste de fases e de gates) |
| Logo acima do card em todas as etapas | FEITO (`StartupFrame`; login via `AuthGate`); símbolo na etapa de boas-vindas |
| Boas-vindas sem 3 cards, com status e privacidade | FEITO |
| Links legais sem URL = pendência de publicação, sem registrar aceite | FEITO (`WelcomeStep.test.tsx`) |
| Galeria de temas do editor / terminal, sem `<select>` nativo | FEITO (`controls.tsx`: Select com teclado, Stepper, Segmented, Toggle) |
| Remover "Importar do VS Code" do onboarding | FEITO; o painel continua em Configurações (usado fora do onboarding) |
| Agentes / GitHub / Integrações com estados reais, sem botões fictícios | FEITO; integrações só "Configurar depois" / "Não usar" |
| Voltar / Pular por enquanto / Continuar; pular registra a etapa adiada | FEITO (`choices.deferred`); não ativa nem conecta |
| Recuperar onboarding interrompido | VALIDADO no app: reinício na etapa 4 retomou na etapa 4 sem apresentação |
| Não repetir após concluir | VALIDADO no app: reinício abriu direto a IDE |
| Resumo sem "Verificando…" infinito | FEITO (`useEnvironment` com prazo de 10 s e nova tentativa) |
| Responsivo | VALIDADO (abaixo) |

## Testes

- Vitest: **126 arquivos / 854 testes OK**; `tsc` e ESLint limpos. Novos/reescritos: `startup-state` (migração v2→v3, fases, pular),
  `startup-gates`, `BrandPresentation`, `FirstRunFlow` (12), `WelcomeStep`, `PersonalizationWizard`, `csp-config`.
- App empacotado: apresentação, login, 6 etapas, retomada, conclusão e reinício.
- Matriz de resolução (30 combinações etapa × tamanho: 1280×720, 1366×768, 1440×900, "1920×1080", 960×600): em todas, **sem rolagem horizontal,
  nada fora do cartão e "Continuar" visível** (rodapé fixo). A janela foi limitada pela tela a 1455×861, então "1920×1080" **não** foi uma janela de 1920.

## Problemas encontrados na validação e corrigidos

1. Ícones de status (`svg`) caíam numa linha acima do texto (reset global `display:block`).
2. O rodapé de ações exigia rolar até o fim em etapas longas; agora é fixo na base e encosta na borda da janela.
3. Cartões de galeria exibiam blocos de seleção de texto (`user-select`).
4. Rótulo impreciso "Em breve neste build" para integração não configurada no servidor; agora "Indisponível neste ambiente".
5. Cada etapa agora volta ao topo ao trocar.
6. **CSP de produção** (achado do diagnóstico de renderização): `dangerousDisableAssetCspModification: ["style-src"]` em `tauri.conf.json` + teste de regressão.

## Limitações e pendências

- Login real (Google/GitHub/e-mail) **não** foi exercitado: a variante com login obrigatório usou API fictícia (mostrou o erro "Load failed" tratado); o login normal usou a sessão já existente no chaveiro.
- OAuth do GitHub pelo onboarding, Trello/Notion/Linear e termos/privacidade: dependem de configuração do servidor/URLs públicas (pendência de publicação).
- Cursor do terminal: só "piscante" (o terminal integrado não tem opção de formato); não foi criado seletor que não funcione.
- Uma ocorrência isolada: logo após "Entrar no Cactos IDE" a configuração reapareceu em modo de revisão. **Não reproduzida** em 2 conclusões seguintes
  (permaneceu na Home por 9 s) nem localizada no código (só o botão "Personalizar IDE" reabre). Mantido como risco baixo, a observar.
- `PersonalizationGate.tsx` ficou como alias de `SetupGate`, e `PersonalizationWizard.tsx` agora contém "Aparência e editor": reaproveitei os nomes porque
  a exclusão de arquivos com edições do Codex foi bloqueada; podem ser renomeados/removidos com a sua autorização.
- Alterações **não commitadas** (a árvore mistura trabalho do Codex); nenhum push.
- Build instalado/release e Windows/Linux: não testados.

---

# Rodada 2: apresentação e padronização da marca

Capturas: `reports/qa/assets/marca/`. Validado no app empacotado (fluxo normal e variante com login obrigatório).

## Entregue

- **Componente único `BrandLogo`** (`startup/shared/BrandLogo.tsx`): logo completa OFICIAL (`/brand/cactos-wordmark-green.png`, símbolo + "Cactos IDE", proporção 1505×420 preservada),
  variantes `hero` (340 px, apresentação), `md` (184 px, login/cadastro/recuperação e as 6 etapas) e `sm` (148 px). Usado por `StartupFrame` e `AuthGate`, então tamanho,
  alinhamento e espaçamento são idênticos (medido: 184×51 em login, cadastro, recuperação e etapas).
- **Apresentação nova**: "Um novo jeito de desenvolver." + subtítulo pedido + Começar / Pular apresentação. Sem cards, ícones, pilares ou ilustrações.
  Entrada em cascata só com `opacity`/`transform` (brilho verde → símbolo → nome → título → subtítulo → botões, ~1,4 s); o símbolo e o nome são duas camadas recortadas do **mesmo arquivo oficial**.
  Os botões já funcionam e o foco já está em "Começar" durante a animação (nada atrasa a inicialização). `prefers-reduced-motion` desliga tudo (teste de CSS).
- **Login/cadastro/recuperação**: logo completa acima do cartão preto; título 24 px + subtítulo; botões Google/GitHub/Entrar com a mesma altura (44 px); campos de 42 px com foco verde e estado inválido vermelho (`:user-invalid`); lógica de autenticação intacta.
- **Terminal**: grade de 4 colunas alinhada, cartões de mesma altura, destaque verde no selecionado, seletores e passo numérico de 38 px. Configurações persistidas e terminal real intactos.

## Testes

Vitest **130 arquivos / 877 testes** OK, `tsc` e ESLint limpos. Novos: `BrandLogo` (4), `BrandPresentation` (2), gates e fluxo atualizados.
No app: apresentação (quadros em ~1 s e final), login, cadastro, recuperação e etapas 1, 3, 5 e 6; logo sem sobreposição com a barra de progresso.

## Limitações

- Tema claro: o onboarding é sempre escuro (identidade aprovada); não há variante clara.
- Os quadros da animação são amostras (o primeiro caiu na recarga da página); a ordem símbolo → nome não foi gravada em vídeo, só validada pelo CSS/teste.
- Durante o QA a janela recebeu interações que não eram minhas (campos do cadastro já preenchidos, apresentação avançada, interruptores ligados). Não são do app, mas
  explicam os episódios isolados citados acima; recomenda-se não usar o mouse sobre a janela de QA durante as baterias.
- Login real (Google/GitHub/e-mail), release/instalado e Windows/Linux: não testados.
