# Distribuição e releases

O procedimento atualizado para GitHub Releases, canais Beta/Produção e manifestos na API própria está em [GITHUB_RELEASES_SETUP.md](../release/GITHUB_RELEASES_SETUP.md). As instruções abaixo sobre `release_base_url` e `updater.json` foram substituídas por esse fluxo.

## Fluxo atual

O workflow manual `.github/workflows/release.yml` compila artefatos por sistema/arquitetura e os armazena como artefatos do job. Ele não cria uma release pública, não faz deploy e não atualiza o endpoint de produção. A chave privada de assinatura do updater Tauri permanece em `TAURI_SIGNING_PRIVATE_KEY` nos secrets de CI; somente a chave pública e o endpoint HTTPS entram na configuração do bundle.

Para executar o workflow, o mantenedor autorizado inicia `Release artifacts` em `workflow_dispatch`, após revisar versão, changelog, configuração de CI e disponibilidade dos secrets. O input `version_tag` exige a tag SemVer exata; o workflow prepara um pacote de release para revisão, sem publicar nada.

## Secrets e validação macOS

A assinatura do updater e a assinatura de código Apple têm propósitos diferentes. A do updater é obrigatória; a da Apple é opcional (decisão de custo zero, issue #6). Configure em GitHub Actions, sem adicionar valores ao repositório:

- Opcional: `APPLE_CERTIFICATE`, certificado `.p12` Developer ID exportado em Base64.
- Opcional: `APPLE_CERTIFICATE_PASSWORD`, senha usada ao exportar o `.p12`.
- Opcional: `APPLE_ID`, `APPLE_PASSWORD` e `APPLE_TEAM_ID`, credenciais para notarização Apple.
- `TAURI_SIGNING_PRIVATE_KEY` e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: assinatura do updater Tauri.
- Variables `CACTOS_UPDATER_PUBLIC_KEY` e `CACTOS_UPDATER_ENDPOINT`: chave pública e endpoint HTTPS do updater.

Sem nenhum dos cinco secrets Apple, o workflow usa `signingIdentity: "-"` para criar uma assinatura ad hoc válida no bundle inteiro; o gate `codesign --verify --deep --strict` valida o `.app`. Com os cinco, importa o certificado em keychain efêmero, exige uma identidade `Developer ID Application` explícita e também valida Gatekeeper (`spctl --assess`) e o ticket stapled do DMG (`xcrun stapler validate`). Se só parte dos secrets estiver configurada, o job falha. Builds ad hoc continuam sem notarização e podem exigir autorização individual em Privacidade e Segurança; não é possível remover todos os avisos do Gatekeeper sem Developer ID e notarização.

Builds locais também usam assinatura ad hoc por padrão, sem exigir Apple Developer Program. Isso garante integridade estrutural do bundle, não identidade confiável nem notarização. Para distribuir sem aviso em máquinas de terceiros, é necessário Developer ID e notarização. Consulte as instruções de [instalação](../../apps/web/src/docs/pages/instalacao.md) e a documentação oficial do [Tauri](https://v2.tauri.app/distribute/sign/macos/) e da [Apple](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution).

## Assinatura Authenticode Windows (opcional)

O job Windows aceita `WINDOWS_CERTIFICATE` (PFX codificado em Base64) e `WINDOWS_CERTIFICATE_PASSWORD` como GitHub Secrets. A variável de repositório `WINDOWS_CERTIFICATE_TIMESTAMP_URL` deve apontar para um serviço RFC 3161 confiável em HTTPS. O workflow importa o certificado somente no runner efêmero, seleciona certificado com chave privada e EKU de Code Signing, extrai o thumbprint para a configuração Tauri e valida o status e o thumbprint Authenticode de cada instalador NSIS.

Se o certificado não estiver configurado, o job continua gerando o pacote assinado pelo updater Tauri, mas avisa que o instalador não tem Authenticode; pela decisão de custo zero, esse instalador é distribuído assim mesmo, e o SmartScreen pede confirmação na primeira execução. A configuração gerada é coberta por `pnpm release:config:test`. Assinatura Windows exige certificado de code signing e pode continuar exibindo avisos SmartScreen até o arquivo/certificado acumular reputação; consulte a [documentação oficial do Tauri para Windows](https://v2.tauri.app/distribute/sign/windows/).

## Publicação e updater

Depois de revisar os artefatos e checksums, o workflow manual `Publish release` usa um GitHub App limitado ao repositório de distribuição para criar um rascunho. A promoção de rascunho para release é outra execução manual, protegida pelo environment `cactos-releases`, por confirmação textual e por autorização explícita. O `GITHUB_TOKEN` do repositório principal não recebe escrita no repositório externo. Antes de publicar, instalar uma versão anterior assinada num dispositivo de teste e confirmar detecção, verificação de assinatura, atualização, preservação de dados e reinício.

Não publicar releases enquanto os secrets, os domínios, a política de rollback e os testes por sistema/arquitetura não estiverem validados. Windows e Linux também precisam de verificação nos respectivos runners; assinatura de executáveis Windows depende de certificado disponível e não é declarada por este workflow como validada.
