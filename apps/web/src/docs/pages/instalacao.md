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

## Liberar o app na primeira abertura

Os instaladores da Cactos ainda não têm certificado da Apple nem da Microsoft. Os arquivos são verificados por checksum e as atualizações são assinadas, mas, na primeira vez, o sistema pede que você confirme que quer abrir o app.

### macOS

1. Abra a **Cactos IDE**. O macOS avisa que não pode verificar o desenvolvedor. Clique em **Concluído**.
2. Abra **Ajustes do Sistema → Privacidade e Segurança**.
3. Role até a mensagem sobre a Cactos IDE e clique em **Abrir mesmo assim**.
4. Confirme com a senha do Mac.

Se o macOS disser que o app "está danificado", remova a marca de quarentena pelo Terminal e abra de novo:

```bash
xattr -dr com.apple.quarantine "/Applications/Cactos IDE.app"
```

### Windows

1. Execute o instalador. O Windows mostra **O Windows protegeu o computador**.
2. Clique em **Mais informações**.
3. Clique em **Executar assim mesmo**.

### Linux

Não há passo extra além da permissão de execução mostrada acima.

> [!NOTE]
> Esse passo só é necessário na primeira instalação. As atualizações seguintes são instaladas pelo próprio app.

## Stable ou Alpha

A página de download oferece dois canais:

- **Stable** recebe as versões já testadas. É o recomendado.
- **Alpha** recebe as novidades antes, com mais chance de algo quebrar.

O canal fica definido pela versão que você instala. Para mudar de canal, baixe e instale a versão do outro canal. Veja [Atualizações](/docs/atualizacoes).

## Requisitos

- Tela de pelo menos 1000 × 680 pixels, o tamanho mínimo da janela.
- [Git](https://git-scm.com) instalado, para clonar repositórios e usar o painel de Git. Abrir pastas funciona sem ele.
- Pelo menos um agente instalado. Veja [Conectar seus agentes](/docs/conectar-agentes).
