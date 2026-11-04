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

## Avisos de segurança na primeira abertura

Builds macOS sem Apple Developer ID são assinados ad hoc e não notarizados. A assinatura criptográfica dos pacotes do atualizador é independente da assinatura Apple do aplicativo. Por isso, o Gatekeeper pode exigir uma autorização manual e não é possível eliminar todos os avisos em Macs de terceiros sem Developer ID e notarização.

### macOS

1. Baixe a Cactos IDE somente pelo [canal oficial de releases](https://github.com/yagostn/cactos-ide-releases/releases) e confira o checksum publicado, quando disponível.
2. Mova o app para **Aplicativos** e tente abri-lo uma vez.
3. Se o aviso disser que o desenvolvedor não pode ser verificado, abra **Ajustes do Sistema → Privacidade e Segurança**, localize o bloqueio recente e escolha **Abrir Mesmo Assim**. Confirme a decisão e a senha do Mac.

Essa autorização é específica para o app e mantém o Gatekeeper ativo. Não use comandos para remover a quarentena em massa. Se o macOS disser que o app **está danificado** ou a verificação de assinatura falhar, não force a abertura: apague essa cópia, baixe novamente do canal oficial e contate o suporte. Essa mensagem pode indicar um bundle inválido ou alterado, não apenas falta de notarização.

O macOS pode não oferecer **Abrir Mesmo Assim** para um app com assinatura inválida. Nessa situação, somente uma nova versão corretamente empacotada resolve o problema.

### Windows

1. Execute o instalador. O Windows mostra **O Windows protegeu o computador**.
2. Clique em **Mais informações**.
3. Clique em **Executar assim mesmo**.

### Linux

Não há passo extra além da permissão de execução mostrada acima.

> [!NOTE]
> A verificação criptográfica do atualizador Tauri continua ativa e usa uma chave independente. Não desative o Gatekeeper para instalar a IDE.

## Stable ou Alpha

A página de download oferece dois canais:

- **Stable** recebe as versões já testadas. É o recomendado.
- **Alpha** recebe as novidades antes, com mais chance de algo quebrar.

O canal fica definido pela versão que você instala. Para mudar de canal, baixe e instale a versão do outro canal. Veja [Atualizações](/docs/atualizacoes).

## Requisitos

- Tela de pelo menos 1000 × 680 pixels, o tamanho mínimo da janela.
- [Git](https://git-scm.com) instalado, para clonar repositórios e usar o painel de Git. Abrir pastas funciona sem ele.
- Pelo menos um agente instalado. Veja [Conectar seus agentes](/docs/conectar-agentes).
