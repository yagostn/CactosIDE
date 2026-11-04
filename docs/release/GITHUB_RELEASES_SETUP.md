# GitHub Releases: instaladores e atualização

## Estado e limites

O código permanece no repositório **privado** `yagostn/CactosIDE`. Na auditoria de 2026-10-31, o repositório não tinha secrets nem variables de Actions configurados. O workflow `release.yml` prepara `cactos-ide-release-stage`; o workflow `publish-release.yml`, sempre manual e protegido pelo environment `cactos-releases`, cria o rascunho e somente publica um rascunho já revisado após confirmação explícita.

O segundo repositório público de distribuição é `yagostn/cactos-ide-releases` e deve conter somente binários e documentação de distribuição. Um GitHub Release sempre oferece arquivos fonte gerados a partir do repositório que o hospeda; por isso não publique releases binárias no repositório privado se a intenção for acesso público, nem torne o repositório do código público.

## Versionamento e canais

O número do app deve ser igual em `apps/desktop/package.json`, `apps/desktop/src-tauri/Cargo.toml`, `Cargo.lock` (pacote `cactos-ide`) e `tauri.conf.json`. A UI lê a versão instalada do Tauri. A tag da release deve ser exatamente `v<versão>`; por exemplo, `v0.3.0-alpha.2` ou `v0.3.0`. A data do commit não substitui esse número. `node scripts/check-release-version.mjs v0.3.0-alpha.2` confere a igualdade antes do build. **Não há incremento automático de versão.**

Alpha aceita somente `x.y.z-alpha.N` marcada como prerelease. Stable aceita somente `x.y.z` sem prerelease. A seleção usa SemVer numérico e ignora rascunhos, releases parciais, URLs divergentes e versões como `qa.1`. Ela não usa `/releases/latest` para Alpha. Cada release precisa ter quatro instaladores, quatro pacotes assinados do updater e `latest.json`. Pacotes de todas as plataformas precisam vir do **mesmo workflow e versão**. Releases incompletas não aparecem na landing nem no endpoint do updater.

## Preparação dos builds

No repositório privado, configure:

- Variables de repositório `CACTOS_API_URL`, `CACTOS_PUBLIC_RELEASE_REPO`, `CACTOS_UPDATER_PUBLIC_KEY` e `CACTOS_UPDATER_ENDPOINT`. Esses valores entram no bundle e não são segredos.
- Secrets de repositório `TAURI_SIGNING_PRIVATE_KEY` e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. A chave privada nunca deve ser gravada no repositório, artefatos ou logs.
- Opcional, para macOS notarizado: `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`. Configure os cinco ou nenhum. O workflow importa o certificado em keychain efêmero, seleciona uma identidade `Developer ID Application` e a fornece explicitamente ao Tauri; o keychain é removido ao final do job.
- Opcional, para Windows sem aviso do SmartScreen: `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` e a variable HTTPS `WINDOWS_CERTIFICATE_TIMESTAMP_URL`.

### Distribuição sem custo (decisão atual)

Por decisão do projeto (issue #6), a Cactos é distribuída sem conta Apple Developer e sem certificado Authenticode. Sem os secrets `APPLE_*`, o workflow assina o bundle macOS inteiro de forma ad-hoc (`signingIdentity: "-"`) e verifica a assinatura do `.app` e o checksum do DMG. Isso garante que o pacote não esteja estruturalmente corrompido, mas não fornece Developer ID nem notarização; o macOS ainda pode exigir autorização individual e não se deve prometer ausência de avisos. Sem `WINDOWS_CERTIFICATE`, o SmartScreen pedirá confirmação. As instruções para autorização manual estão em `/docs/instalacao`; nunca remova globalmente a quarentena nem desative o Gatekeeper. A assinatura do updater (minisign/Tauri) continua obrigatória e independente da assinatura Apple.

Valores Alpha esperados:

- `CACTOS_API_URL=https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com`
- `CACTOS_PUBLIC_RELEASE_REPO=yagostn/cactos-ide-releases`
- `CACTOS_UPDATER_ENDPOINT=https://cactos-ide-api-staging-d4322b88bc0d.herokuapp.com/api/updates/alpha`

O endpoint deve terminar em `/api/updates/alpha` para versão Alpha e `/api/updates/stable` para Stable. A checagem de configuração rejeita canal divergente. Use a mesma chave pública no build e a chave privada de assinatura no CI. A chave privada nunca entra no repositório nem no frontend. A chave pública pode ser divulgada. **Não existe chave de assinatura configurada atualmente; peça autorização ao proprietário antes de gerar uma nova.** Quando autorizada, use o procedimento oficial do Tauri (`pnpm --filter @cactos-ide/desktop tauri signer generate`), guarde o arquivo privado em cofre seguro, configure privada e senha como secrets e a pública como variable. Preserve a chave privada existente caso alguma instalação já confie nela; trocar a chave sem migração impede atualizações.

Execute o workflow manual `Release artifacts` informando a tag exata. Ele roda testes, valida a versão, compila macOS ARM64, macOS Intel, Windows x64 e Ubuntu x64, assina o macOS com Developer ID ou ad-hoc, exige a assinatura dos pacotes Tauri, prepara checksums e gera `latest.json`. A etapa final usa `minisign` com a chave pública para verificar cada pacote e a versão vinculada à assinatura. Se um job falhar ou faltar qualquer artefato, o stage não é produzido.

## Revisão e publicação autorizada

Configure o environment `cactos-releases` restrito à branch `main`. Quando o plano do GitHub permitir, habilite também required reviewers; no plano atual essa protection rule não está disponível, portanto o fluxo mantém rascunho, revalidação criptográfica e confirmação textual exata antes da publicação. Crie um GitHub App instalado somente em `yagostn/cactos-ide-releases`, com permissão **Contents: Read and write** e nenhuma permissão administrativa. Guarde `CACTOS_RELEASES_APP_PRIVATE_KEY` como secret do environment e `CACTOS_RELEASES_APP_ID` como variable do environment. O `GITHUB_TOKEN` do repositório principal continua apenas com leitura e não é usado para escrever no repositório externo.

Após revisar `cactos-ide-release-stage`, execute manualmente `Publish release` no modo `create-draft`, informando o ID da execução e a tag. O workflow baixa o stage da execução bem-sucedida na `main`, revalida lista de arquivos, checksums, manifesto e assinaturas, e cria somente um rascunho. Faça os testes de instalação e updater usando o rascunho revisado. Para publicar, obtenha autorização explícita e execute novamente no modo `publish-existing`, digitando `PUBLICAR <tag>`. O workflow baixa os assets remotos, revalida-os e recusa sobrescrever uma release existente.

Depois da publicação, execute `CACTOS_PUBLIC_RELEASE_REPO=yagostn/cactos-ide-releases node scripts/validate-published-release.mjs alpha|stable VERSAO`. O script verifica seleção SemVer, digest do manifesto, presença dos quatro instaladores e quatro pacotes assinados e disponibilidade HTTP dos links. Configure a Config Var `CACTOS_PUBLIC_RELEASE_REPO=yagostn/cactos-ide-releases` na API Heroku para ativar `/api/releases/alpha`, `/api/releases/stable` e `/api/updates/<canal>`. A landing consulta os endpoints de catálogo em cada abertura. A API envia `Cache-Control: no-store` e armazena a lista do GitHub em memória por no máximo 60 segundos; falhas deixam o canal indisponível, sem servir um manifesto antigo indefinidamente.

## Teste do updater e recuperação

O plugin Tauri verifica a assinatura criptográfica do pacote com a chave embutida. O frontend também compara SemVer e recusa downgrade ou prerelease no canal Stable. O canal do desktop é definido pelo SemVer instalado e pelo endpoint embutido no build; mudar uma preferência antiga não troca o canal. Teste cenário de versão atual, versão maior, Alpha mais recente, erro de rede, pacote ausente, assinatura inválida e reinício. Testes nativos de instalador e assinatura dependem de runners ou máquinas macOS, Windows e Linux; testes Node/React locais não os substituem.

Para corrigir instalações antigas sem updater, baixe e instale manualmente um bundle assinado atual da arquitetura correta. O instalador `0.1.2` da prerelease QA é estático e não ganha commits futuros. Não aponte um manifesto novo para binários antigos. Para reverter uma publicação, retire a release problemática do catálogo público somente após avaliar usuários afetados e publique uma **nova versão SemVer maior** contendo o código corrigido. Não anuncie versão menor: o updater bloqueia downgrade. Se um manifesto ou asset foi comprometido, suspenda o canal e investigue a chave antes de republicar.

Referências: [Updater Tauri 2](https://v2.tauri.app/plugin/updater/) e [GitHub REST Releases](https://docs.github.com/en/rest/releases/releases).
