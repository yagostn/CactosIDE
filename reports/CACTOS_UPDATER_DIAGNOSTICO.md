# Diagnóstico de distribuição e atualização — 2026-10-28

## Estado observado antes das alterações

- Repositório `yagostn/CactosIDE`: **privado**. A única release existente é a prerelease `v0.1.2-qa.1`, com um DMG Apple Silicon. Ela não é uma release Alpha SemVer e não cobre Windows, Linux nem macOS Intel.
- `apps/desktop/package.json`, `src-tauri/Cargo.toml` e `tauri.conf.json`: `0.1.2`. O `package.json` da raiz e o da landing são `0.1.0`, mas não controlam a versão do bundle Tauri.
- Tauri 2, `@tauri-apps/plugin-updater` e `tauri-plugin-updater` já estão presentes. `createUpdaterArtifacts` é `false` no config base. O workflow manual injeta chave pública, endpoint e assinatura somente quando os secrets estão presentes; nenhum `latest.json` está versionado.
- O CI comum gera bundles de QA sem updater configurado. O comando Rust `updater_status` informa indisponibilidade nesse caso. O frontend já impede downgrade após `check`, mas usa comparação SemVer permissiva para strings inválidas e só expõe Stable; a tag QA não corresponde ao número do app.
- A landing usa `/api/downloads`, cujo manifesto vem de `CACTOS_RELEASE_MANIFEST` em arquivo local da API. Não consulta GitHub Releases e depende da publicação manual do arquivo; um manifesto antigo pode anunciar um instalador antigo indefinidamente. A interface não separa macOS ARM/Intel nem mostra versão e data da publicação.
- O workflow `release.yml` apenas gera artefatos de Actions. O `merge-release-metadata.mjs` pode gerar manifesto parcial com o conjunto de metadados recebido e não verifica a existência remota dos links. Não há gate de publicação baseado em quatro plataformas, nem ligação transacional entre release, catálogo e updater.

## Causa provável do relato

O DMG entregue foi um build `0.1.2` de QA, publicado em repositório privado com tag `v0.1.2-qa.1`. Ele não recebeu automaticamente commits posteriores; reinstalar o mesmo arquivo reproduz o mesmo código. Como o updater desse build não tem chave/endpoint, ele não consegue encontrar atualizações. O caminho da landing/API pode ainda apontar para manifesto anterior. A data de commit não altera a versão do aplicativo.

Como o bundle QA já declara `0.1.2`, uma futura release Stable com o mesmo número também não será considerada atualização. A migração desse DMG para o fluxo assinado exige instalação manual de uma versão maior, com arquitetura correta. A chave e o endpoint do updater não podem ser acrescentados retroativamente a um binário já distribuído.

## Limites verificados

Não foi encontrada chave privada no repositório. A existência e validade dos secrets de Actions e certificados Apple/Windows não podem ser comprovadas localmente. Não há release completa assinada para testar instalação fim a fim em três sistemas. A distribuição pública requer um repositório **separado e público só para binários**, ou outra origem pública, sem tornar público este código-fonte.

## Preparação local realizada

O código agora valida SemVer e sincronização de `package.json`/Cargo/Tauri; prepara quatro instaladores e quatro pacotes do updater no mesmo workflow; recusa release mais recente incompleta; lê Alpha/Stable de um repositório público de binários configurável; verifica digest do `latest.json`; e mostra na landing versão, data, notas e links por plataforma e arquitetura. O endpoint da API usa cache de até 60 segundos e resposta `no-store`. O desktop mantém a verificação criptográfica do Tauri, verifica versão superior e recusa canal divergente. Nenhum release, deploy, commit ou push foi feito nesta mudança.

## Pendências externas

Configurar repositório público de binários, secrets de assinatura Tauri e Apple, certificado Windows, variáveis da API/Actions e executar os quatro builds em CI. A assinatura real, instalação e atualização fim a fim em macOS, Windows e Linux ainda não podem ser certificadas sem esses recursos e sem uma versão assinada publicada mediante autorização.
