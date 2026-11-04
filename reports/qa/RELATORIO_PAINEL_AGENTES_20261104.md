# Painel de Agentes: redesign compacto e monitoramento (2026-11-04)

Validado em app Tauri **empacotado** (debug, frontend de produção, identificador isolado `dev.cactoside.qa.agents`), com dados reais desta máquina.
Capturas: `reports/qa/assets/agentes/`. Não houve instalação nem substituição do app principal.

## O que mudou

| Item | Antes | Agora |
|---|---|---|
| Cabeçalho | eyebrow "WORKSPACE", subtítulo longo, card "Monitoramento ativo" | "Agentes" · "Atividade e consumo em tempo real" + atualizar/adicionar/configurar |
| Resumo | card grande | uma linha: `N detectados · M em execução · K com consumo` e "Atualizado às HH:MM" discreto (ou "Offline · últimas leituras") |
| Cartão | ~250 px: provedor, versão, 3 linhas por janela, fonte, textos de consentimento | **64–90 px**: ícone, nome, estado, consumo principal, barras finas |
| Estados | rótulos soltos | Em execução (verde, com origem) · Disponível (cinza) · Autenticação necessária (amarelo) · Aguardando aprovação (amarelo) · Não instalado · Erro (vermelho) · Status desconhecido |
| Origem | misturada no texto | "Em execução — Cactos IDE" × "Em execução — Terminal externo" (só com execução confirmada) |
| Consumo | percentual + disponibilidade + fonte + renovação sempre visíveis | `5h: 45% usado · Semanal: 52% usado`; barras verde (<70) / amarela (70–89) / vermelha (≥90); neutro quando indisponível |
| Dados antigos | apresentados como atuais | último valor mantido com **"desatualizado · HH:MM"** (> 30 min), barras esmaecidas |
| Detalhes | tabs sempre prontas | ao expandir (um cartão por vez): janelas completas (usado, disponível, renova em), fonte, última leitura, provedor, versão, autenticação, origem, sessões, ajustes, capacidades |

## Funcional (não só visual)

- **Login detectado automaticamente** (`use-agent-auth.ts`): para CLIs instaladas com comando oficial de status (Claude, Codex, Cursor, Kiro), uma por vez,
  cache de 5 min, cancelável, só leitura do código de saída (nenhum token). Falha de consulta **não** vira "Autenticação necessária". Nada é ativado.
- **Origem da execução por eventos reais**: início por evento da sessão em ~3 s; término ao fim da sessão; atividade externa por varredura adaptativa (30 s).
- **Bug corrigido (Rust, `agent_activity.rs`)**: processos auxiliares lançados pelo próprio app (`claude auth status`, `codex login status`, `--version`)
  eram contados como "terminal externo" (o Kiro apareceu "em execução" sem nenhum processo). Agora descendentes diretos do app que não são sessão/terminal não contam. Teste de regressão incluso.
- **Desempenho**: o pulso dos indicadores animava `box-shadow` (repintura contínua) e custava **~5% de CPU** do processo principal só com o painel aberto
  (IPC e varredura somam <10 ms; confirmado: 0 chamadas IPC em 62 s). Reescrito com `transform`+`opacity`; teste de CSS impede a volta.

## Medições (app empacotado de debug, processo principal; WebView não medido)

| Situação | CPU (tempo de CPU em 60 s) | RAM |
|---|---|---|
| Painel fechado | 0,73% – 0,77% de um núcleo | ~146 MB |
| Aberto, **antes** da correção do pulso | 4,7% – 5,1% | ~146 MB |
| Aberto, **depois** | 0,93% | ~146 MB |
| 1ª abertura (detecção das CLIs + 1ª leitura) | rajada única de ~5,8% em ~60 s | – |

## Validação no app empacotado

- 8 agentes detectados; Codex e Claude com consumo **real** (Claude 42→45% entre leituras; Codex "desatualizado · 10:12"); Kiro/Cursor "Disponível" por 6 leituras após a correção.
- Processo externo controlado (`copilot` → `sleep`): "Disponível" → "Em execução — Terminal externo" em ~31 s; de volta em ~30 s após encerrar.
- Tarefa real do Codex iniciada pela IDE: card passou a "Em execução — Cactos IDE" em ~3 s.
- Larguras **420 / 360 / 320 / 280 px** (cartão expandido): sem rolagem horizontal, nada fora do painel, sem texto cortado sem `title`, sem sobreposição.

## Limitações dos provedores e pendências

- **Gemini CLI, Copilot CLI, Cursor, Kiro, Antigravity, Grok**: sem fonte confiável de consumo → "Consumo indisponível" (nada estimado). O Gemini ainda está bloqueado pela conta (`UNSUPPORTED_CLIENT`).
- **Claude**: consumo via API oficial só com consentimento (Keychain pode pedir autorização).
- **Codex**: dado vem dos `rate_limits` gravados pela própria CLI; fica "desatualizado" quando a CLI não roda.
- Atividade externa é **por nome do executável** (processo, não conversa), por isso "parcial"; latência de até ~30 s.
- A verificação de login só existe para 4 CLIs; as demais mostram "Disponível" sem afirmar autenticação.
- O app de QA encerrou uma vez sozinho durante a bateria de consultas (sem relatório de falha); não reproduzido.
- Persistência do histórico/preferências do monitor já existia e não foi alterada. Windows/Linux, build instalado/release e WebView (RAM/CPU) não foram medidos.
