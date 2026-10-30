A Cactos não vem com um agente próprio: ela usa os CLIs de IA instalados no seu computador. Cada agente pode ser usado de jeitos diferentes.

## Onde cada agente funciona

| Agente | Comando | Chat | Canvas | Menu + | SSH |
|---|---|---|---|---|---|
| Claude Code | `claude` | Sim | Sim | Sim | Sim |
| Codex | `codex` | Sim | Sim | Sim | Sim |
| Gemini CLI | `gemini` | Sim | Sim | Sim | Sim |
| GitHub Copilot CLI | `copilot` | Não | Sim | Sim | Não |
| Cursor Agent | `cursor-agent` | Não | Sim | Sim | Não |
| Kiro | `kiro-cli` | Não | Sim | Sim | Não |
| Antigravity | `agy` | Não | Sim | Sim | Não |
| Grok CLI | `grok` | Não | Sim | Sim | Não |
| OpenCode, Qwen Code, Trae Agent | `opencode`, `qwen`, `trae-cli` | Não | Não | Sim | Não |
| Aider, Goose, Amp, Droid | — | Não | Não | Se instalado | Não |

- **Chat:** conversa com plano, aprovação de escrita e anexos. Veja [Chat](/docs/chat).
- **Canvas:** o painel **Agente CLI** abre o agente num terminal interativo. Veja [Canvas](/docs/canvas).
- **Menu +:** abre o agente numa nova aba de terminal, só em projetos locais.

> [!NOTE]
> Kiro e Antigravity funcionam só no macOS e no Linux. Os demais funcionam nos três sistemas.

## Permissões no terminal

Ao abrir um agente em terminal, escolha como ele pede permissão: **Configurações próprias**, **Pedir aprovação**, **Automático** ou **Total**. Se o agente não suportar o modo escolhido, a Cactos usa as configurações próprias dele, nunca um modo mais permissivo.

## Agente personalizado

Use qualquer outro CLI em **Configurações → Agentes → Adicionar agente personalizado**. Informe nome, comando, argumentos e, se precisar, o caminho do executável, a pasta de trabalho e um ícone.

Agentes personalizados abrem em terminal, pelo menu **+** ou pelo canvas, em projetos locais. Eles não aparecem no Chat.
