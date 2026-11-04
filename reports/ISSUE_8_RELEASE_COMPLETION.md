# Issue #8 — auditoria e preparação da primeira release Alpha

Data da auditoria: 2026-10-31  
Repositório: `yagostn/CactosIDE`  
Branch auditada: `main` (`668c890`, alinhada com `origin/main` no início do trabalho)  
Versão candidata: `v0.2.0-alpha.1`

## Resumo executivo

O código local foi preparado para a primeira Alpha, sem commit, push, merge ou publicação. O versionamento está sincronizado, a implementação já aprovada no PR #7 foi reaproveitada, o resolvedor de releases foi endurecido e foi criado um fluxo manual em duas etapas para rascunho e publicação usando credencial de escopo mínimo. A chave Tauri foi gerada e armazenada com segurança, os valores do workflow foram configurados e a API de staging foi atualizada no Heroku.

A distribuição ainda não pode ser executada. Os bloqueios externos são: cobrança do Actions bloqueada e GitHub App de escopo mínimo ainda não criado/instalado. O environment `cactos-releases` existe e está restrito à `main`, mas o plano atual não permite required reviewers. Não existem artefatos `v0.2.0-alpha.1` para testar.

## 1. Inventário das nove tarefas da Issue #8

| # | Tarefa | Estado | Evidência / pendência |
|---|---|---|---|
| 1 | Gerar e configurar a chave do updater | **Concluída** | Par novo gerado após autorização. Privada e senha armazenadas no Keychain; secrets configurados no GitHub; chave pública configurada como variable. Nenhum valor secreto foi registrado no repositório ou relatório. |
| 2 | Conferir variables do workflow | **Concluída** | `CACTOS_API_URL`, `CACTOS_PUBLIC_RELEASE_REPO`, `CACTOS_UPDATER_ENDPOINT` e `CACTOS_UPDATER_PUBLIC_KEY` estão configuradas como GitHub Variables; os dois valores privados estão nos GitHub Secrets. |
| 3 | Configurar `CACTOS_PUBLIC_RELEASE_REPO` no Heroku | **Concluída** | Config Var aplicada em staging (release Heroku v26) e API atual implantada pela Build API (v27), sem commit ou push. As quatro rotas agora respondem com os erros de ausência esperados. |
| 4 | Dar permissão de escrita no repositório público | **Parcialmente concluída** | `yagostn` tem `admin` e `caio-machado-dev` tem `write`. O workflow ainda não tem identidade externa: falta criar/instalar o GitHub App restrito ao repositório de distribuição. |
| 5 | Tratar `v0.1.0-BETA` | **Parcialmente concluída** | A tag não foi renomeada nem removida. O resolvedor ignora o formato incompatível e agora recua somente para outra release completa e válida. Alterar a release continua bloqueado por autorização. |
| 6 | Definir e sincronizar `v0.2.0-alpha.1` | **Concluída localmente** | Quatro arquivos sincronizados e `node scripts/check-release-version.mjs v0.2.0-alpha.1` passou. A tag ainda não existe. |
| 7 | Gerar stage, criar rascunho e publicar | **Pendente** | Workflows preparados, mas não executados. Bloqueios: cobrança, GitHub App e ausência das mudanças no remoto. O environment já existe e está restrito à `main`. |
| 8 | Testar instalação e autoupdate | **Pendente** | Não há instaladores da candidata. Nenhum teste nativo em macOS Intel, Windows ou Linux foi alegado. |
| 9 | Validar release publicada e landing | **Pendente** | Scripts, seleção automática e rotas da API estão preparados, mas não existe release candidata publicada para validar downloads reais. |

## 2. Estado do PR #7

- PR #7: **merged** em `develop` no commit `d8c7c8c3`.
- A `main` remota auditada ainda não contém esse merge.
- PR #11 (`develop` → `main`) permanece aberto.
- PR #10 contém a sincronização de versão, mas permanece aberto. Foi encontrado um erro em seus testes: os fixtures ainda apontavam para `/api/updates/stable` depois da mudança para Alpha. Isso foi corrigido localmente.
- As alterações relevantes do PR #7 foram reaproveitadas na árvore local, sem merge ou cherry-pick: assinatura ad-hoc macOS, notarização opcional, Windows sem Authenticode, documentação e aviso na landing.

## 3. Chaves de assinatura

### Estado configurado

- `TAURI_SIGNING_PRIVATE_KEY`: configurada nos GitHub Secrets.
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: configurada nos GitHub Secrets.
- `CACTOS_UPDATER_PUBLIC_KEY`: configurada nas GitHub Variables; entra na configuração Tauri somente durante o build de distribuição.
- `CACTOS_UPDATER_ENDPOINT`: configurado como GitHub Variable para `/api/updates/alpha`.
- A cópia privada foi armazenada no Keychain do macOS sob o serviço `CactosIDE.TAURI_SIGNING_PRIVATE_KEY_BASE64`; a senha está no serviço `CactosIDE.TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. O primeiro item precisa ser decodificado de Base64 antes de uma recuperação manual.
- O material temporário de geração foi removido após a verificação do Keychain e o cadastro no GitHub.
- `v0.1.0-BETA` contém somente um DMG; `v0.1.2-qa.1` foi documentada como build sem updater. Não há evidência de instalações anteriores confiando em outra chave do updater.

### Destino correto de cada valor

| Nome | Destino | Secreto? | Motivo |
|---|---|---:|---|
| `TAURI_SIGNING_PRIVATE_KEY` | GitHub Actions Secret | Sim | Assina os pacotes de atualização. |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | GitHub Actions Secret | Sim | Protege a chave privada. |
| `CACTOS_UPDATER_PUBLIC_KEY` | GitHub Actions Variable | Não | É incorporada no bundle e usada na verificação do stage. |
| `CACTOS_UPDATER_ENDPOINT` | GitHub Actions Variable | Não | URL HTTPS incorporada ao bundle; para esta Alpha termina em `/api/updates/alpha`. |
| `CACTOS_PUBLIC_RELEASE_REPO` | GitHub Variable e Heroku Config Var | Não | Define a fonte pública de releases no CI e backend. |

### Política de preservação

O par atual deve ser preservado permanentemente. Uma troca futura exige plano de migração, porque instalações distribuídas com esta Alpha passarão a confiar na chave pública incorporada. A chave privada não deve ser copiada para chat, issue, relatório, log ou repositório.

## 4. GitHub Actions

### Configuração auditada/preparada

- `.github/workflows/release.yml` agora se chama **Release artifacts** e mantém `permissions: contents: read`.
- Matriz: macOS ARM64 (`macos-15`), macOS Intel (`macos-15-intel`), Windows x64 (`windows-2022`) e Linux x64 (`ubuntu-22.04`).
- Bundles: DMG, NSIS EXE, AppImage e DEB; o catálogo público exige DMG ARM64/x64, EXE x64 e AppImage x64.
- Dependências Linux: WebKitGTK 4.1, AppIndicator, librsvg, DBus e patchelf.
- A assinatura Tauri/minisign continua obrigatória; Apple Developer ID e Authenticode são opcionais.
- A chave privada do updater fica disponível somente no preflight e nos steps de configuração/build que assinam pacotes; não é exposta a `pnpm install`, upload de artefatos ou outros steps.
- O stage final permanece `cactos-ide-release-stage`.
- A validação prévia falha sem as variables/secrets necessários e não imprime valores sensíveis.
- O CI de bundles foi limitado a `workflow_dispatch`, evitando consumo de runners nativos em todo PR.

### Publicação entre repositórios

O `GITHUB_TOKEN` do repositório principal não é usado para escrever no repositório público. Foi adicionado `.github/workflows/publish-release.yml` com duas ações manuais:

1. `create-draft`: baixa um stage de uma execução bem-sucedida na `main`, revalida tudo e cria somente um rascunho.
2. `publish-existing`: baixa os assets do rascunho, revalida-os, exige a confirmação textual `PUBLICAR <tag>` e só então remove o estado draft.

Credencial proposta: GitHub App instalado somente em `yagostn/cactos-ide-releases`, com `Contents: Read and write`. Não precisa de `Administration`, `Actions`, `Issues`, `Members` ou acesso a outros repositórios.

### Estado externo

- GitHub Variables configuradas: `CACTOS_API_URL`, `CACTOS_PUBLIC_RELEASE_REPO`, `CACTOS_UPDATER_ENDPOINT`, `CACTOS_UPDATER_PUBLIC_KEY`.
- GitHub Secrets configurados: `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
- GitHub Variable pendente: `CACTOS_RELEASES_APP_ID`.
- GitHub Secret pendente: `CACTOS_RELEASES_APP_PRIVATE_KEY`.
- Environment `cactos-releases`: criado e restrito à branch `main`. O GitHub rejeitou required reviewers e wait timer porque o plano atual não suporta essas protection rules; o workflow preserva as barreiras de rascunho, validação e confirmação textual.
- Actions do repositório estão habilitados, mas execuções recentes falham antes de iniciar: `recent account payments have failed or your spending limit needs to be increased`.

## 5. API Heroku

- App: `cactos-ide-api-staging`.
- `/api/health`: HTTP 200.
- `/api/releases/alpha`: HTTP 503 `release_unavailable`.
- `/api/releases/stable`: HTTP 503 `release_unavailable`.
- `/api/updates/alpha`: HTTP 404 `updater_manifest_unavailable`.
- `/api/updates/stable`: HTTP 404 `updater_manifest_unavailable`.
- `CACTOS_PUBLIC_RELEASE_REPO`: configurada como `yagostn/cactos-ide-releases`.
- Heroku v26: alteração da Config Var. Heroku v27: deploy `issue-8-working-tree` pela Build API, sem commit ou push.
- A API implantada implementa as quatro rotas. Catálogo ausente retorna 503; manifesto de updater ausente retorna 404. Isso confirma que `v0.1.0-BETA` não foi selecionada.
- Respostas usam `Cache-Control: no-store`; a consulta à lista do GitHub é armazenada em memória por até 60 segundos.
- O dyno `web` voltou a `up` após o deploy e `/api/health` permaneceu HTTP 200.

## 6. Permissões do repositório público

- `yagostn/cactos-ide-releases` existe e é **PUBLIC**.
- GitHub Releases funciona; há uma release publicada.
- `yagostn`: `admin`.
- `caio-machado-dev`: `write`.
- A branch `main` não possui branch protection.
- Ainda falta a identidade do workflow. O GitHub App deve receber somente `Contents: Read and write` nesse repositório.
- O environment do repositório principal está restrito à `main`. Required reviewers não está disponível no plano atual; a confirmação explícita dentro do workflow é a barreira adicional contra publicação acidental.

## 7. Release antiga `v0.1.0-BETA`

- Estado: prerelease publicada, não draft.
- Asset único: `Cactos.IDE_0.1.0.MACos-ARM64.dmg`.
- Tamanho: 15.043.384 bytes.
- Downloads registrados pelo GitHub: 1.
- Não é possível inferir instalação a partir de um download; não há telemetria comprobatória.
- A tag não segue `vX.Y.Z` nem `vX.Y.Z-alpha.N` e o nome do asset não segue o contrato atual.
- O backend local a ignora. A landing não possui links fixos para ela e usa somente o catálogo retornado pela API.
- Recomendação segura: manter a release como legado até confirmar se há usuário; opcionalmente renomear o título e adicionar aviso de obsolescência. Não renomear a tag nem excluir sem autorização. O risco operacional já está mitigado pelo resolvedor.

## 8. Versão Alpha candidata

Arquivos sincronizados em `0.2.0-alpha.1`:

- `apps/desktop/package.json`
- `apps/desktop/src-tauri/Cargo.toml`
- `apps/desktop/src-tauri/Cargo.lock`
- `apps/desktop/src-tauri/tauri.conf.json`

`v0.2.0-alpha.1` não existe nas tags ou releases auditadas. É numericamente superior a `0.1.x`; tags `qa` e `BETA` são incompatíveis com os canais atuais e não participam da seleção.

Comando executado com sucesso:

```bash
node scripts/check-release-version.mjs v0.2.0-alpha.1
```

## 9. Builds disponíveis

- `v0.2.0-alpha.1`: nenhum build disponível.
- `v0.1.0-BETA`: somente DMG ARM64, incompatível com o contrato atual.
- `v0.1.2-qa.1`: prerelease parcial de QA no repositório principal, sem updater.
- Nenhum `cactos-ide-release-stage` completo foi gerado nesta auditoria.

## 10. Landing e resolvedor de releases

- A landing consulta `/api/releases/<canal>`; não há uma segunda seleção independente de tags.
- Se Stable estiver indisponível na primeira abertura, a landing tenta Alpha automaticamente.
- macOS oferece ARM64 e x64 manualmente; Windows e Linux oferecem x64.
- O resolvedor ignora draft, tag incompatível, release parcial, URL divergente, digest ausente, manifesto corrompido e target incorreto.
- Uma tag mais alta incompleta/corrompida não bloqueia uma release anterior completa do mesmo canal.
- O updater recusa versão igual/inferior, canal incompatível e SemVer inválida. Uma instalação Alpha aceita somente outra `-alpha.N` superior; trocar para Stable continua sendo uma instalação manual do outro canal.

## 11. Testes executados

Executados localmente, com testes unitários isolados de serviços externos:

- `check-release-version`: passou para `v0.2.0-alpha.1`.
- 15 testes Node de release/configuração/stage/resolvedor: passaram.
- 14 testes Vitest do updater: passaram.
- `git diff --check`: passou.
- Os dois workflows modificados e o novo workflow foram analisados pelo parser do Prettier sem erro de YAML.
- `pnpm install --frozen-lockfile`: concluiu com o lockfile atual.
- `pnpm web:build`: passou (`tsc` + Vite, 32 módulos transformados).
- Checagem sintática completa da API e quatro testes do resolvedor: passaram antes do deploy.
- Deploy da API por Heroku Build API: build `46e4ff82-3842-4f71-a204-b45ce2fd6188` concluído com sucesso.
- Consulta pública após o deploy: health 200, catálogos 503 e manifests de updater 404 com erros específicos esperados; todas as respostas verificadas usam `Cache-Control: no-store`.

O bloqueio inicial de dependências locais foi resolvido sincronizando `node_modules` com o lockfile; a landing compilou com sucesso depois disso.

## 12. Testes pendentes

- Build real dos quatro targets no GitHub Actions.
- Verificação do DMG ad-hoc nos runners ARM64 e Intel.
- Instalação, abertura, login, projeto, terminal, API, agentes e versão em macOS ARM64, macOS Intel, Windows x64 e Linux x64.
- Atualização real no macOS: Alpha anterior → Alpha superior, download, assinatura, instalação e reinício.
- Cenários nativos: versão atual, manifesto ausente, assinatura inválida, arquivo ausente, falha de conexão, versão inferior e arquitetura incompatível.
- Validação do rascunho e da release publicada.
- Downloads reais na landing após deploy da API.

## 13. Configurações manuais necessárias

1. Resolver a cobrança/limite do GitHub Actions em **Settings → Billing & plans**.
2. Criar um GitHub App instalado somente em `yagostn/cactos-ide-releases`, com `Contents: Read and write`, e configurar `CACTOS_RELEASES_APP_ID` e `CACTOS_RELEASES_APP_PRIVATE_KEY` no environment `cactos-releases`.
3. Levar as mudanças locais para o fluxo de revisão sem usar merge automático nesta auditoria.
4. Rodar **Release artifacts** para `v0.2.0-alpha.1` e revisar `cactos-ide-release-stage`.
5. Rodar **Publish release** em `create-draft`.
6. Executar os testes nativos e de updater.
7. Após autorização explícita, rodar **Publish release** em `publish-existing`.
8. Executar:

```bash
CACTOS_PUBLIC_RELEASE_REPO=yagostn/cactos-ide-releases \
node scripts/validate-published-release.mjs alpha v0.2.0-alpha.1
```

## 14. Problemas encontrados

- PR #7 não está na `main` remota.
- PR #10 deixou fixtures Stable depois de mudar o app para Alpha.
- O endpoint e a chave pública eram tratados como secrets; foram corrigidos para variables públicas no workflow local.
- O workflow original não possuía autenticação nem etapa de publicação entre repositórios.
- A seleção original parava na tag SemVer mais alta mesmo quando incompleta; agora procura a release completa mais recente.
- O updater Alpha aceitava uma versão Stable retornada indevidamente; agora recusa canal divergente.
- Actions bloqueado por cobrança.
- O plano atual não aceita required reviewers ou wait timer no environment; ele foi limitado à `main` e o workflow exige confirmação textual.
- A branch `main` do repositório de distribuição não possui proteção.

## 15. Checklist da Issue #8

- [x] Chaves configuradas
- [ ] GitHub Actions configurado — código, quatro variables, dois secrets e environment prontos; cobrança e GitHub App pendentes
- [x] API configurada
- [ ] Permissões verificadas — permissões humanas confirmadas; identidade do workflow pendente
- [x] Release antiga tratada — mitigada pelo resolvedor; nenhuma mutação da tag/release
- [x] Versionamento sincronizado
- [ ] Workflow validado — validação local passou; execução remota/nativa pendente
- [ ] Instalação testada
- [ ] Updater testado — lógica unitária passou; teste nativo ponta a ponta pendente
- [ ] Downloads da landing validados — lógica preparada; API/release pública pendentes

## Próximo passo imediato

Resolver a cobrança do Actions e criar o GitHub App de escopo mínimo. A chave e a API de staging já estão prontas; sem cobrança funcional não é possível produzir os artefatos nativos e sem a identidade cross-repo não é possível criar o rascunho no repositório público.
