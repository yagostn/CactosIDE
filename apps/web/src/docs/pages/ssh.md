Abra projetos que estão num servidor e use terminais, Git e agentes direto nele.

## Adicionar um servidor

Em **Configurações → Remote SSH e hosts**, adicione um host com:

- **Nome** para identificar o servidor.
- **Host** ou o alias do seu `~/.ssh/config`.
- **Usuário**.
- **Arquivo de identidade**, se quiser. Vazio usa o SSH agent ou o `~/.ssh/config`.
- **Encaminhar SSH agent**, opcional.

Você também pode importar os aliases do `~/.ssh/config`. Hosts com curingas e diretivas `Include` não são importados.

## Requisitos

- **Login sem senha**, por chave ou SSH agent. A Cactos não pede senha de servidor.
- **Fingerprint já confiável.** No primeiro acesso a um servidor, conecte uma vez por um terminal do sistema e confirme a fingerprint.

A Cactos não copia sua chave privada.

## Abrir um projeto remoto

Na tela inicial, escolha **Conectar a um host SSH**, selecione o servidor e informe o caminho absoluto da pasta. Você também pode clonar um repositório direto no servidor.

## O que roda no servidor

| Recurso | Em projetos SSH |
|---|---|
| Terminal | Sim |
| Git (stage, commit, pull, fetch) | Sim |
| Git (amend, push, comparação) | Não |
| Chat | Claude Code, Codex e Gemini CLI |
| Anexos de imagem no Chat | Não |
| Task Hub e pull requests via `gh` | Sim |
| Checkpoints, Supervisor e Memória | Não |
| Criar projeto vazio | Não |
