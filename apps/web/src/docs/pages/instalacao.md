## Escolha o instalador

Cada sistema tem um arquivo diferente. Baixe na [página de download](/#downloads).

| Sistema | Arquivo | Para quem |
|---|---|---|
| macOS Apple Silicon | `.dmg` | Macs com chip M1 ou mais novo |
| macOS Intel | `.dmg` | Macs com processador Intel |
| Windows | `.exe` | Windows 10 e 11, 64 bits (x64) |
| Linux | `.AppImage` | Distribuições x86_64 |

> [!TIP]
> Não sabe qual chip seu Mac tem? Abra o menu Apple e clique em **Sobre este Mac**. Se aparecer "Chip Apple M…", baixe a versão Apple Silicon.

Não há versões para Windows ARM nem para Linux ARM.

## Instale

### macOS

1. Abra o arquivo `.dmg`.
2. Arraste a **Cactos IDE** para a pasta **Aplicativos**.
3. Abra o app pela pasta Aplicativos ou pelo Spotlight.

### Windows

1. Execute o arquivo `.exe`.
2. Siga os passos do instalador.
3. Abra a **Cactos IDE** pelo menu Iniciar.

### Linux

Dê permissão de execução ao AppImage e abra o arquivo:

```bash
chmod +x Cactos-IDE_*_linux-x64.AppImage
./Cactos-IDE_*_linux-x64.AppImage
```

## Stable ou Alpha

A página de download oferece dois canais:

- **Stable** recebe as versões já testadas. É o recomendado.
- **Alpha** recebe as novidades antes, com mais chance de algo quebrar.

O canal fica definido pela versão que você instala. Para mudar de canal, baixe e instale a versão do outro canal. Veja [Atualizações](/docs/atualizacoes).

## Requisitos

- Tela de pelo menos 1000 × 680 pixels, o tamanho mínimo da janela.
- [Git](https://git-scm.com) instalado, para clonar repositórios e usar o painel de Git. Abrir pastas funciona sem ele.
- Pelo menos um agente instalado. Veja [Conectar seus agentes](/docs/conectar-agentes).
