# Distribuição e releases

O procedimento atualizado para GitHub Releases, canais Alpha/Stable e `latest.json` está em [GITHUB_RELEASES_SETUP.md](../release/GITHUB_RELEASES_SETUP.md). As instruções abaixo sobre `release_base_url` e `updater.json` foram substituídas por esse fluxo.

## Fluxo atual

O workflow manual `.github/workflows/release.yml` compila artefatos por sistema/arquitetura e os armazena como artefatos do job. Ele não cria uma release pública, não faz deploy e não atualiza o endpoint de produção. A chave privada de assinatura do updater Tauri permanece em `TAURI_SIGNING_PRIVATE_KEY` nos secrets de CI; somente a chave pública e o endpoint HTTPS entram na configuração do bundle.

Para executar o workflow, o mantenedor autorizado inicia `Release signed artifacts` em `workflow_dispatch`, após revisar versão, changelog, configuração de CI e disponibilidade dos secrets. O input `version_tag` exige a tag SemVer exata; o workflow prepara um pacote de release para revisão, sem publicar nada.

## Secrets e validação macOS

A assinatura do updater e a assinatura de código Apple têm propósitos diferentes. Para que o job macOS prossiga, configure em GitHub Actions, sem adicionar valores ao repositório:

- `APPLE_CERTIFICATE`: certificado `.p12` Developer ID exportado em Base64.
- `APPLE_CERTIFICATE_PASSWORD`: senha usada ao exportar o `.p12`.
- `APPLE_ID`, `APPLE_PASSWORD` e `APPLE_TEAM_ID`: credenciais para notarização Apple, preferencialmente uma senha específica de app.
- `TAURI_SIGNING_PRIVATE_KEY` e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: assinatura do updater Tauri.
- `CACTOS_UPDATER_PUBLIC_KEY` e `CACTOS_UPDATER_ENDPOINT`: chave pública e endpoint HTTPS do updater.

O workflow falha antes da compilação macOS se algum dos cinco dados Apple estiver ausente. Após o build, valida o bundle com `codesign --verify --deep --strict`, Gatekeeper (`spctl --assess`) e o ticket stapled do DMG (`xcrun stapler validate`). Essas verificações ainda precisam ser executadas em um workflow real com secrets válidos; não foram executadas localmente nem publicam o artefato.

O certificado precisa ser uma identidade Developer ID adequada à distribuição fora da App Store. A assinatura ad hoc não é aceita pelo job como substituta. A documentação oficial do Tauri descreve [assinatura e notarização macOS](https://v2.tauri.app/distribute/sign/macos/).

## Assinatura Authenticode Windows (opcional até provisionada)

O job Windows aceita `WINDOWS_CERTIFICATE` (PFX codificado em Base64) e `WINDOWS_CERTIFICATE_PASSWORD` como GitHub Secrets. A variável de repositório `WINDOWS_CERTIFICATE_TIMESTAMP_URL` deve apontar para um serviço RFC 3161 confiável em HTTPS. O workflow importa o certificado somente no runner efêmero, seleciona certificado com chave privada e EKU de Code Signing, extrai o thumbprint para a configuração Tauri e valida o status e o thumbprint Authenticode de cada instalador NSIS.

Se o certificado não estiver configurado, o job continua gerando o pacote assinado pelo updater Tauri, mas avisa que o instalador não tem Authenticode; esse artefato não deve ser apresentado como instalador Windows pronto para distribuição pública. A configuração gerada é coberta por `pnpm release:config:test`. Assinatura Windows exige certificado de code signing e pode continuar exibindo avisos SmartScreen até o arquivo/certificado acumular reputação; consulte a [documentação oficial do Tauri para Windows](https://v2.tauri.app/distribute/sign/windows/).

## Publicação e updater

Depois de revisar os artefatos e checksums do workflow, o mantenedor autorizado pode publicar o pacote no repositório público de binários. O `latest.json` versionado dentro da release é validado pela API antes de ser servido no endpoint do canal. Essa etapa é separada da geração de artefatos e requer aprovação explícita. Antes de produção, instalar uma versão anterior assinada num dispositivo de teste e confirmar detecção, verificação de assinatura, atualização, preservação de dados e reinício.

Não publicar releases enquanto os secrets, os domínios, a política de rollback e os testes por sistema/arquitetura não estiverem validados. Windows e Linux também precisam de verificação nos respectivos runners; assinatura de executáveis Windows depende de certificado disponível e não é declarada por este workflow como validada.
