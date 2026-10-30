Este guia leva da instalação até o primeiro diff revisado, em cinco passos.

## 1. Entre na sua conta

Ao abrir o app, entre com e-mail e senha, Google ou GitHub. Na primeira vez, um assistente rápido pergunta sobre agentes, Git e integrações. Tudo pode ser mudado depois em **Configurações**.

## 2. Abra um projeto

Na tela inicial, escolha uma das opções:

![Diálogo para adicionar um projeto](/docs/add-project.webp "Adicione um projeto local ou num servidor SSH.")

- **Navegar pela pasta:** abre uma pasta que já existe. Pode ser um projeto, um repositório Git ou uma pasta com vários repositórios.
- **Clonar de URL:** clona um repositório Git. Pede a URL, o nome e a pasta de destino, e usa as credenciais Git do seu sistema.
- **Criar novo projeto:** cria uma pasta vazia. Não roda `git init`.
- **Conectar a um host SSH:** abre uma pasta num servidor. Veja [Servidores via SSH](/docs/ssh).

## 3. Peça uma tarefa a um agente

Abra o modo **Chat** na barra lateral, escolha o agente (Claude Code, Codex ou Gemini CLI) e descreva a tarefa. Por exemplo:

```text
Valide o CEP internacional no AddressForm e cubra com testes.
Me mostre o diff antes de aplicar.
```

Por padrão, o agente trabalha em **somente leitura**. Se ele precisar escrever no projeto, o Chat pede sua aprovação antes. Veja [Chat](/docs/chat).

## 4. Revise o que mudou

Abra o painel do **Git**, à direita. Ele lista cada arquivo alterado e mostra o diff. Você pode colocar em stage um arquivo inteiro ou só um trecho, ou descartar o que não quiser.

## 5. Faça o commit

Escreva a mensagem e clique em **Commit**, ou em **Commit e enviar**. Se quiser, peça a mensagem a um agente: a Cactos mostra o que será enviado antes. Veja [Git e revisão](/docs/git).

> [!TIP]
> Antes de cada sessão com permissão de escrita, a Cactos cria um checkpoint do projeto. Se algo der errado, dá para voltar ao estado anterior.
