# Home: redesign, barra superior e seletor de Espaço de Trabalho (2026-11-04)

Validado no app Tauri **empacotado** (debug, frontend de produção, id isolado `dev.cactoside.qa.agents`). Capturas antes/depois: `reports/qa/assets/home/`
(`0-ANTES-*` × `1-DEPOIS-*`, menu, novo espaço, IDE sincronizada). Nenhum push, deploy nem instalação.

## Barra superior (medido no app)
| Item | Resultado |
|---|---|
| Logo | asset oficial `cactos-wordmark-green.png` (símbolo + nome), **116×32 px** (era 140×39: −17%), proporção 1505:420 preservada, 9–10× a resolução exibida (nítida em Retina) |
| Alinhamento | centro da logo a **20 px** = centro dos semáforos do macOS; início a 106 px (≈30 px depois dos controles); a barra é área de arraste |
| Conta/Configurações | avatar 30 px, bloco da conta 38 px e botão 38 px, **todos centrados em 29 px** (centro da barra de 58 px); tamanhos preservados |
| Plataformas | macOS: reserva de 84 px + 22 px; Windows/Linux: 22 px à esquerda e 150 px à direita para controles (CSS por `data-os`; **só macOS foi executado**) |

## Seletor de Espaço de Trabalho (reaproveita o sistema real)
- `WorkspaceSwitcher` ganhou `variant="home"`: mesma lógica da sidebar (sincronização de organizações, papéis, `tenancy_set_active`, criação local, `bump()`), menu agrupado em
  "Seus espaços" (Pessoal e locais) e "Equipes" (organizações), etiqueta discreta (Local/Equipe), item marcado e "+ Criar espaço de trabalho" (mesmo modal existente). Nada paralelo.
- Posição: abaixo do subtítulo, antes dos cards, alinhado à esquerda com o título (largura 125 px com "Pessoal").
- Troca rápida: uma segunda escolha durante a troca em andamento é ignorada (guard `switching`).
- Estados: só Pessoal (um item), múltiplos espaços, acesso revogado (backend volta ao Pessoal; seletor e listas recarregam), API fora do ar (mantém os espaços conhecidos e mostra o aviso no menu).
- Backend continua autoridade: nada de autorização foi alterado; permissões por papel e SSH seguem os gates existentes (`active_for_create`, `require_project_access`).

## Validação real no app
- Menu abre/fecha; criar "Equipe QA" pela UI → seletor e backend (`tenancy_active`) passam a "Equipe QA"; recentes viram o novo estado vazio.
- Verificação atômica com os comandos que as ações da Home chamam: espaço novo começa **vazio**; `create_project` grava só no espaço ativo; o Pessoal não muda; alternar Pessoal/Equipe lista cada conjunto separado.
- **Persistência**: após reiniciar o app, o backend, o seletor e os recentes continuam em "Equipe QA".
- **Sincronia Home ↔ IDE**: abrir o recente leva à IDE e o seletor da sidebar mostra "Equipe QA" com só o projeto dele.

## Testes
Vitest 131 arquivos / 891 testes OK (na última rodada completa); `tsc` e ESLint limpos. Novos: `WorkspaceSwitcher` variante Home (7), `EmptyWorkspaceHome` (8), `path-display` (4).
A última rodada completa teve uma falha intermitente em `orchestrator.test` (13/13 isoladamente, 2 vezes; arquivo não alterado).

## Limitações e observações
- **Abrir pasta / Clonar / SSH** pelas caixas nativas e rede não foram automatizados: validei os comandos de backend que elas chamam (`add_existing_project`, `create_project`); `clone_project` e SSH dependem de rede/host e seguem cobertos pelos testes Rust existentes.
- Abrir pela Home uma pasta já registrada em **outro** espaço devolve o projeto existente (não duplica nem move); vale decidir se deve avisar o usuário.
- Permissão de criação negada (papel VIEWER) e organizações reais não foram exercitadas (sem organização neste ambiente); cobertas por testes do backend.
- Larguras < 1000 px: a janela tem mínimo de 1000 px, então os breakpoints estreitos (2 colunas ≤ 960; 1 coluna ≤ 520) **não** puderam ser validados na janela real.
- Em vários momentos a janela de QA recebeu cliques/teclas que não eram do meu roteiro (troca para Pessoal, projeto aberto); por isso a verificação de integração foi feita de forma atômica.
- Windows/Linux e build instalado/release: não testados.
- Alterações **não commitadas** (árvore compartilhada com o Codex). Backup do módulo/arquivos anteriores em `reports/qa/legacy-backup-onboarding-20261104/`.
