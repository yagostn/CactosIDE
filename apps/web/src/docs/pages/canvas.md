O Canvas é uma mesa visual onde você organiza agentes, terminais, notas e outros painéis do projeto. Cada projeto pode ter vários canvas, listados na barra lateral.

![Canvas com uma nota de objetivo ligada a dois agentes e um terminal](/docs/canvas.webp "Uma nota de objetivo ligada ao Claude Code, ao Codex e a um terminal.")

## Adicionar painéis

Clique em **+** na barra de ferramentas e escolha o tipo de painel.

![Menu para adicionar painéis ao canvas](/docs/canvas-add.webp "O menu de painéis. Use a busca para encontrar um tipo.")

| Painel | O que faz |
|---|---|
| Agente CLI | Abre um agente num terminal interativo real. |
| Terminal | Shell do sistema no diretório do projeto. |
| Bloco de notas | Documento com salvamento automático. |
| Git | Estado, alterações e commit do repositório. |
| Navegador | Página web real, com perfil de cookies à sua escolha. |
| Tarefas | Lista do Task Hub (GitHub, Trello, Notion, Jira). |
| Texto e Desenho | Anotações soltas e desenho livre sobre o quadro. |
| Anexo | Referência a um arquivo ou imagem local. |
| Checkpoints | Pontos de restauração do projeto. |
| Supervisor | Transforma um objetivo num plano revisável para vários agentes. |
| Gerenciador de tarefas | Tarefas dos agentes em lista ou Kanban. |
| Memória do projeto | Decisões e convenções compartilhadas entre agentes. |

Sem projeto aberto, os painéis de agente, terminal, Git, checkpoints e orquestração ficam indisponíveis. Em projetos SSH, Checkpoints, Supervisor, Gerenciador de tarefas e Memória não estão disponíveis.

## Nada começa sozinho

Ao abrir um canvas, agentes e terminais aparecem parados, com a mensagem "Nada foi iniciado automaticamente ao abrir o canvas". Clique em **Iniciar** em cada painel quando quiser rodá-lo. Se havia uma sessão anterior ainda ativa, use **Reconectar**.

## Conexões

Arraste da borda de um painel até outro para ligá-los. As conexões são **visuais**: mostram como o trabalho se organiza, mas não enviam dados nem iniciam nada. Dê duplo clique numa conexão para escrever um rótulo.

> [!NOTE]
> Ao enviar uma tarefa para um painel de agente, o texto é colado no terminal sem Enter. Você revisa e envia.

## Barra de ferramentas

| Ferramenta | Atalho |
|---|---|
| Selecionar | `V` |
| Mão (mover o quadro) | `H` |
| Texto | `T` |
| Desenhar | `D` |
| Enquadrar tudo | `1` |
| Desfazer / Refazer | `⌘Z` / `⌘⇧Z` |

A barra também tem **Anexar**, **Organizar painéis** (pode ser desfeito) e zoom. Na engrenagem, ative **Encaixar na grade** e **Mostrar minimapa**.

## Modelos

Na tela inicial, você pode começar um canvas a partir de um modelo, como Full Stack, Code Review, Correção de bugs ou Equipe multiagente. O modelo só cria os painéis; nada é executado.
