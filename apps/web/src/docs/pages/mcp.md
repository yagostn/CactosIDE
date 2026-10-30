O MCP Hub é um cadastro central de servidores [MCP](https://modelcontextprotocol.io) para os agentes do seu computador. Fica em **Configurações → MCP Hub**.

## O que ele faz

- Cadastra servidores MCP locais (stdio) ou remotos (HTTP).
- Testa a conexão de cada servidor. Nada roda até você clicar em **Testar**.
- Guarda os segredos dos servidores no cofre do sistema, não em arquivos de texto.
- Importa e sincroniza os servidores já configurados em `~/.claude.json` e `~/.codex/config.toml`, sempre com confirmação e cópia de segurança.

## Quais agentes recebem os servidores

| Agente | Como recebe |
|---|---|
| Claude Code | Automaticamente, em cada sessão |
| Codex | Automaticamente, em cada sessão |
| Demais agentes | Configuração manual no próprio agente |

> [!NOTE]
> O teste e a sincronização funcionam só no seu computador, não em servidores SSH.
