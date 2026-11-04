# Atualizações automáticas: auditoria, correções e homologação (2026-11-04)

## O que já existia
Tauri 2 + `tauri-plugin-updater`/`process`, permissão `updater:default`, comando `update_safety`, `lib/updater.ts` (SemVer, canal, preferências), `UpdateDialog`, seção Configurações → Atualizações, `release.yml` (4 plataformas, assinatura) e `publish-release.yml` (rascunho + confirmação), API `/api/updates/{alpha,stable}` que só aceita release completa (4 plataformas), chave pública e segredos de assinatura de produção já configurados.

## Estado da instalação atual do Mac (Cenário B)
`/Applications/Cactos IDE.app` (0.2.0-alpha.1, assinatura ad-hoc) **não contém** chave pública nem endpoint do updater (verificado com `strings`). Ela não consegue se atualizar sozinha: precisa de **uma instalação manual** de uma versão com updater. Dali em diante, as atualizações são automáticas.

## Implementado/corrigido
- Verificação: 1,5 s após abrir, depois a cada 6 h (`startUpdateChecks`), nunca em paralelo, sem consultar com a janela oculta, respeitando "verificar automaticamente"; falha de rede não afeta a IDE. Consultas simultâneas (automática + botão) compartilham uma só ida ao servidor.
- Download com timeout de 20 min (era 2 min para o pacote inteiro).
- Trabalho em andamento (arquivos não salvos, terminais, agentes, workflows, SSH): em vez de bloquear, mostra o aviso e exige confirmação ("Entendo e quero continuar") antes de baixar/reiniciar.
- Causa raiz da tela gigante: o diálogo usava classes utilitárias (`fixed`, `place-items-center`, `z-[70]`, `backdrop-blur-sm`…) que **não existem no CSS gerado**. Reescrito como pop-up compacto não modal no canto inferior direito (344 px, 20 px das bordas, acima da barra de status, sem overlay/trava de foco), fases de download/verificação/instalação/reinício/erro no mesmo pop-up, "Ver novidades" em painel secundário, fade de 200 ms e `prefers-reduced-motion`.
- Não alterados: chaves, endpoints, assinatura e pipeline de produção.

## Bloqueios de produção (não resolvidos)
1. `publish-release.yml` precisa de `vars.CACTOS_RELEASES_APP_ID` e `secrets.CACTOS_RELEASES_APP_PRIVATE_KEY` (GitHub App): **ausentes** no repositório.
2. A API só publica `/api/updates/alpha` com release de **4 plataformas**; hoje `/api/updates/alpha` responde 404.
3. Nada foi commitado nem enviado (árvore compartilhada com o Codex).
4. Os releases são manuais (`workflow_dispatch`) por desenho; não há disparo por tag.

## Homologação (canal isolado; chave de teste, não a de produção)
Repositório público de teste `yagostn/cactos-ide-updater-qa`, release `qa-channel`; app `Cactos QA Updater` (`dev.cactoside.qa.updater`) em `~/Applications/CactosQAUpdater`, A=0.2.0-alpha.2, B=0.2.0-alpha.3, assinatura Tauri verificada pelo cliente com a chave pública de teste.
- Testado no app empacotado: A detecta B; aviso com as notas reais; download, verificação e instalação; app em disco passa a 0.2.0-alpha.3; após reiniciar reporta 0.2.0-alpha.3; projeto, preferências, onboarding e arquivo do projeto preservados.
- Ressalva: a janela de QA recebeu **cliques reais de outra pessoa** (eventos `isTrusted`, nas Configurações), então parte da sequência não foi conduzida por mim; as capturas do pop-up compacto novo (`reports/qa/assets/updater/`) ficaram incompletas.
- Só macOS Apple Silicon testado. Windows/Linux/macOS Intel: não testados. Assinatura de código/notarização Apple: não configuradas (ad-hoc).

## Testes
Vitest 131 arquivos / 898 testes; tsc e ESLint limpos; scripts do pipeline 24/24. Novos: `startUpdateChecks` (2), `UpdateDialog` (9).
