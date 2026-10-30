O Terminal usa o shell real do seu sistema, sem emulação. Rode servidores de desenvolvimento, testes e ferramentas interativas como faria fora da Cactos.

## Abas

- `⌘T` abre um terminal novo no diretório do projeto.
- `⌘W` fecha a aba. Se houver um processo rodando, a Cactos pede confirmação. Dá para desligar isso em **Configurações → Geral**.
- `Ctrl+Tab` e `⌘1…9` alternam entre as abas.

No Windows e no Linux, use `Ctrl` no lugar de `⌘`.

## Terminal global

`⌘⇧T` abre um terminal flutuante que não pertence a nenhum projeto. Ele pode ser movido, redimensionado e minimizado, e fica disponível em qualquer tela. A pasta inicial dele pode ser definida nas **Configurações**.

## Shell

A Cactos usa o shell padrão do sistema: o definido em `$SHELL` no macOS e no Linux, e o PowerShell ou o prompt de comando no Windows. Não é possível escolher outro shell pelo app.

## Copiar e colar

| Ação | macOS | Windows e Linux |
|---|---|---|
| Copiar | `⌘C` | `Ctrl+Shift+C` |
| Colar | `⌘V` | `Ctrl+Shift+V` |
| Interromper | `⌃C` | `Ctrl+C` |

## Em servidores SSH

Em projetos SSH, o terminal abre direto no servidor. Veja [Servidores via SSH](/docs/ssh).

> [!WARNING]
> Terminais não são retomados depois que você fecha o app. Ao trocar de projeto com o app aberto, a Cactos reconecta até 6 sessões que ainda estão rodando.
