O painel do Git fica à direita (`⌘⇧G`). É nele que você revisa o que os agentes mudaram e decide o que entra no repositório.

## Revisar alterações

- Veja os arquivos alterados em lista ou em árvore, com a prévia do diff.
- Coloque em stage ou retire do stage um arquivo inteiro ou só um trecho.
- Descarte alterações, com confirmação.
- Compare a branch atual com uma base e veja o histórico de commits.

## Commit

Escreva a mensagem e escolha:

- **Commit:** grava as alterações em stage.
- **Commit e enviar:** grava e faz push.
- **Amend:** altera o último commit, se ele ainda não foi enviado.

### Mensagem gerada por agente

Peça a mensagem de commit ao Claude Code, ao Codex ou ao Gemini CLI. Antes de enviar, a Cactos mostra exatamente o que será compartilhado com o agente e pede sua autorização. Arquivos sensíveis e trechos que parecem segredos ficam de fora.

## Branches e sincronização

- Troque entre as branches que já existem.
- Para criar uma branch nova, crie uma worktree em **Projetos e worktrees**.
- **Fetch**, **Pull** (só avanço rápido, sem merge automático) e **Push** (sem force) pedem confirmação.

## Pull request

Clique em **Criar PR**, preencha título, descrição, base e branch e confirme. A Cactos usa o [GitHub CLI](https://cli.github.com) (`gh`) com o login que você já fez nele. O repositório precisa ter um remote `origin`.

## Em projetos SSH

Amend, comparação com base e push não estão disponíveis em projetos SSH.
