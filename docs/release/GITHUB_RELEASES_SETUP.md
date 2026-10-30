# GitHub Releases: instaladores e atualização

## Estado e limites

O código permanece no repositório **privado** `yagostn/CactosIDE`. Em 2026-10-28, esse repositório não tinha secrets nem variables de Actions configurados; a única release existente era `v0.1.2-qa.1`, parcial e sem updater. Nenhum arquivo deste fluxo publica uma release automaticamente. O workflow `release.yml` prepara um artefato `cactos-ide-release-stage` para revisão.

Use um **segundo repositório público que contenha somente binários e documentação de distribuição**. Um GitHub Release sempre oferece arquivos fonte gerados a partir do repositório que o hospeda; por isso não publique releases binárias no repositório privado se a intenção for acesso público, nem torne o repositório do código público. Escolha o nome do repositório público antes de configurar `CACTOS_PUBLIC_RELEASE_REPO=owner/repo` no ambiente da API e nas variables do GitHub Actions. O repositório público ainda não foi criado por este trabalho.

## Versionamento e canais

O número do app deve ser igual em `apps/desktop/package.json`, `apps/desktop/src-tauri/Cargo.toml`, `Cargo.lock` (pacote `cactos-ide`) e `tauri.conf.json`. A UI lê a versão instalada do Tauri. A tag da release deve ser exatamente `v<versão>`; por exemplo, `v0.3.0-alpha.2` ou `v0.3.0`. A data do commit não substitui esse número. `node scripts/check-release-version.mjs v0.3.0-alpha.2` confere a igualdade antes do build. **Não há incremento automático de versão.**

Alpha aceita somente `x.y.z-alpha.N` marcada como prerelease. Stable aceita somente `x.y.z` sem prerelease. A seleção usa SemVer numérico e ignora rascunhos, releases parciais, URLs divergentes e versões como `qa.1`. Ela não usa `/releases/latest` para Alpha. Cada release precisa ter quatro instaladores, quatro pacotes assinados do updater e `latest.json`. Pacotes de todas as plataformas precisam vir do **mesmo workflow e versão**. Releases incompletas não aparecem na landing nem no endpoint do updater.

## Preparação dos builds

No repositório privado, configure:

- Variables `CACTOS_API_URL` (HTTPS do ambiente de autenticação de destino) e `CACTOS_PUBLIC_RELEASE_REPO` (`owner/repo` público de binários).
- Secrets `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, `CACTOS_UPDATER_PUBLIC_KEY`, `CACTOS_UPDATER_ENDPOINT`.
- Opcional, para macOS notarizado: `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`. Configure os cinco ou nenhum.
- Opcional, para Windows sem aviso do SmartScreen: certificado Authenticode em `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` e variable HTTPS `WINDOWS_CERTIFICATE_TIMESTAMP_URL`.

### Distribuição sem custo (decisão atual)

Por decisão do projeto (issue #6), a Cactos é distribuída **sem conta Apple Developer e sem certificado Authenticode**. Sem os secrets `APPLE_*`, o workflow assina o bundle macOS de forma **ad-hoc** (`signingIdentity: "-"`): o app abre em Macs com chip Apple, mas sem notarização o macOS bloqueia a primeira abertura. Sem `WINDOWS_CERTIFICATE`, o instalador Windows funciona e o SmartScreen pede confirmação. As instruções para o usuário liberar o app estão em `/docs/instalacao` e na landing. A assinatura do updater (minisign/Tauri) continua obrigatória e não tem custo.

O endpoint deve terminar em `/api/updates/alpha` para versão Alpha e `/api/updates/stable` para Stable. A checagem de configuração rejeita canal divergente. Use a mesma chave pública no build e a chave privada de assinatura no CI. A chave privada nunca entra no repositório nem no frontend. A chave pública pode ser divulgada. **Não existe chave de assinatura configurada atualmente; peça autorização ao proprietário antes de gerar uma nova.** Quando autorizada, use o procedimento oficial do Tauri (`pnpm --filter @cactos-ide/desktop tauri signer generate`), guarde o arquivo privado em cofre seguro e envie somente os valores necessários aos secrets. Preserve a chave privada existente caso alguma instalação já confie nela; trocar a chave sem migração impede atualizações.

Execute o workflow manual `Release artifacts` informando a tag exata. Ele roda testes, valida a versão, compila nos runners macOS ARM64, macOS Intel, Windows x64 e Ubuntu x64, assina o macOS com Developer ID ou ad-hoc (conforme os secrets), exige a assinatura dos pacotes Tauri, prepara checksums e gera `latest.json`. A etapa final usa `minisign` com a chave pública para verificar cada pacote assinado e a versão vinculada ao comentário confiável da assinatura. O arquivo `release-stage` padroniza nomes como `Cactos-IDE_0.3.0_macos-arm64.dmg` e `Cactos-IDE_0.3.0_darwin-aarch64_updater.tar.gz`. Se um job falhar, a etapa de preparação não roda. Se faltar qualquer artefato ou assinatura, ela falha. O instalador Windows sem Authenticode pode ser distribuído; o usuário confirma no SmartScreen na primeira execução.

## Revisão e publicação autorizada

Baixe `cactos-ide-release-stage` do workflow aprovado. Confira `SHA256SUMS.txt`, os binários, a versão de cada bundle, a assinatura macOS (ad-hoc ou notarizada), a assinatura Windows quando houver, as notas da versão e os quatro targets de `latest.json`. Instale a versão anterior em máquinas de teste das três plataformas e valide atualização, preservação de dados e reinício. Crie uma release **rascunho** no repositório público de binários com a tag `v<versão>` e faça upload dos arquivos do stage. Revise todos os links e arquivos antes de publicar o rascunho. A publicação exige autorização explícita do proprietário; este projeto não automatiza esse último passo.

Depois da publicação, execute `CACTOS_PUBLIC_RELEASE_REPO=owner/repo node scripts/validate-published-release.mjs alpha|stable VERSAO`. O script verifica seleção SemVer, digest do manifesto, presença dos quatro instaladores e quatro pacotes assinados e disponibilidade HTTP dos links. Configure `CACTOS_PUBLIC_RELEASE_REPO` na API para ativar `/api/releases/alpha`, `/api/releases/stable` e `/api/updates/<canal>`. A landing consulta os endpoints de catálogo em cada abertura. A API envia `Cache-Control: no-store` e armazena a lista do GitHub em memória por no máximo 60 segundos; falhas deixam o canal indisponível, sem servir um manifesto antigo indefinidamente.

## Teste do updater e recuperação

O plugin Tauri verifica a assinatura criptográfica do pacote com a chave embutida. O frontend também compara SemVer e recusa downgrade ou prerelease no canal Stable. O canal do desktop é definido pelo SemVer instalado e pelo endpoint embutido no build; mudar uma preferência antiga não troca o canal. Teste cenário de versão atual, versão maior, Alpha mais recente, erro de rede, pacote ausente, assinatura inválida e reinício. Testes nativos de instalador e assinatura dependem de runners ou máquinas macOS, Windows e Linux; testes Node/React locais não os substituem.

Para corrigir instalações antigas sem updater, baixe e instale manualmente um bundle assinado atual da arquitetura correta. O instalador `0.1.2` da prerelease QA é estático e não ganha commits futuros. Não aponte um manifesto novo para binários antigos. Para reverter uma publicação, retire a release problemática do catálogo público somente após avaliar usuários afetados e publique uma **nova versão SemVer maior** contendo o código corrigido. Não anuncie versão menor: o updater bloqueia downgrade. Se um manifesto ou asset foi comprometido, suspenda o canal e investigue a chave antes de republicar.

Referências: [Updater Tauri 2](https://v2.tauri.app/plugin/updater/) e [GitHub REST Releases](https://docs.github.com/en/rest/releases/releases).
