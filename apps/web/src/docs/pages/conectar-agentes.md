## 1. Instale o agente

Instale o CLI pelo método oficial de cada provedor. Exemplos:

```bash
npm install -g @anthropic-ai/claude-code   # Claude Code
npm install -g @openai/codex               # Codex
npm install -g @google/gemini-cli          # Gemini CLI
npm install -g @github/copilot             # GitHub Copilot CLI
```

Em **Configurações → Agentes**, a Cactos mostra os agentes que encontrou e os comandos de instalação de cada um.

## 2. Faça login no agente

A Cactos usa o login do próprio CLI e não guarda os tokens dos agentes. Em **Configurações → Contas de provedores**, clique em **Fazer login**: o comando oficial do agente abre numa aba de terminal.

Para conferir se o login funcionou, clique em **Verificar**. Essa verificação existe para Claude Code, Codex, Cursor Agent e Kiro. Para os outros agentes, o status aparece como "Login não verificável", e você confere no próprio CLI.

## 3. Habilite o agente

Em **Configurações → Agentes**, ligue os agentes que quer usar e escolha o padrão do Chat. Só agentes instalados e habilitados aparecem nas listas.

> [!TIP]
> Se um agente instalado não aparecer, confira se o comando dele está no `PATH`. Se não estiver, cadastre-o como [agente personalizado](/docs/agentes#agente-personalizado) informando o caminho completo.
