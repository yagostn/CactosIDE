O Chat é a forma mais direta de trabalhar com um agente: você descreve a tarefa, ele lê o projeto, propõe um plano e mostra o que mudou.

![Conversa com o Claude Code e o painel do Git ao lado](/docs/chat.webp "Uma conversa com o Claude Code. À direita, o painel do Git com os arquivos alterados.")

## Agentes no Chat

O Chat funciona com **Claude Code**, **Codex** e **Gemini CLI**. Para aparecer na lista, o agente precisa estar instalado e habilitado em **Configurações → Agentes**.

Outros agentes, como GitHub Copilot, Cursor Agent ou Kiro, abrem num terminal interativo, pelo [Canvas](/docs/canvas) ou pelo menu **+** das abas. Veja [Agentes compatíveis](/docs/agentes).

A Cactos lembra o agente escolhido em cada projeto e o modelo escolhido para cada agente.

## Permissões

| Modo | O que o agente pode fazer |
|---|---|
| Somente leitura | Ler o projeto e responder. É o padrão. |
| Escrita no projeto | Alterar arquivos do projeto, depois da sua aprovação. |

Quando o agente precisa escrever, o Chat mostra o pedido com os botões **Negar** e **Aprovar e enviar**. Mude o modo padrão em **Configurações → Agentes**.

## Checkpoints automáticos

Antes de cada sessão com permissão de escrita, a Cactos guarda um checkpoint do projeto chamado "Antes de <agente>". Ele não cria commit nem branch. As últimas 30 ficam guardadas, e você pode restaurar qualquer uma pelo painel **Checkpoints**. Para desligar, vá em **Configurações**.

O checkpoint precisa de Git e não funciona em projetos SSH. Nesses casos, aparece só um aviso, e o agente inicia normalmente.

## Anexos

- **Arquivos de texto:** precisam estar dentro do projeto. O conteúdo vai junto com a mensagem.
- **Imagens:** PNG, JPEG, GIF e WebP, até 50 MB, com Claude Code, Codex e Gemini CLI.

Anexos não são enviados em projetos SSH.

## Voz

Clique no microfone para ditar a mensagem. A Cactos usa o [whisper.cpp](https://github.com/ggml-org/whisper.cpp) local se ele estiver instalado; se não, usa o ditado do sistema. O texto vai para a caixa de mensagem para você revisar. O áudio nunca é enviado ao agente.

## Histórico

Abra **Histórico de conversas** para buscar e retomar conversas anteriores. O histórico fica no seu computador.
