O modo **Tarefas** (Task Hub) traz issues e cartões de ferramentas externas para dentro do projeto.

## Fontes disponíveis

| Fonte | Como conecta | O que dá para fazer |
|---|---|---|
| GitHub Issues | GitHub CLI (`gh`) do seu computador | Ler, comentar, fechar e reabrir |
| GitHub Projects | GitHub CLI (`gh`) | Ler. Escrever exige o escopo `project` |
| Jira Cloud | Conta conectada pela Cactos | Ler. Mudar status depende da configuração |
| Linear | Conta conectada pela Cactos | Ler e sincronizar |
| Trello e Notion | Conta conectada pela Cactos | Ainda em configuração |

Para o GitHub, faça login no `gh` antes (`gh auth login`). A Cactos usa essa sessão e não lê o seu token. Para o GitHub Projects, o login precisa do escopo `read:project`:

```bash
gh auth refresh -s read:project
```

Comentar, fechar e reabrir sempre pedem confirmação.

## Visões

- **Lista**, **Kanban** e **Minhas** (tarefas atribuídas a você).
- Sincronização automática a cada 15 minutos, opcional, depois que você escolhe um repositório ou quadro.

## Levar uma tarefa para o trabalho

- **Enviar ao agente** abre o Chat com o Codex e o texto da tarefa.
- **Canvas** cria um painel com a tarefa no canvas aberto.
