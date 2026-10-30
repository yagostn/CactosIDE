## Como funciona

A Cactos verifica automaticamente se há uma versão nova. Quando encontra uma:

1. avisa e mostra o que mudou;
2. baixa e instala só depois da sua confirmação;
3. pergunta antes de reiniciar, se você mantiver essa opção ligada.

Cada atualização é verificada com uma assinatura digital antes de ser instalada.

> [!IMPORTANT]
> A instalação fica bloqueada enquanto houver terminais, processos, agentes ou conexões SSH ativos. Encerre-os para atualizar sem perder trabalho.

## Canais

O canal fica definido pela versão instalada:

- uma versão Stable só recebe atualizações Stable;
- uma versão Alpha só recebe atualizações Alpha.

Para mudar de canal, baixe e instale a versão do outro canal na [página de download](/#downloads). A Cactos nunca instala uma versão mais antiga que a atual.

## Ajustes

Em **Configurações → Atualizações**:

- **Verificar automaticamente:** ligado por padrão.
- **Perguntar antes de reiniciar:** pode ser desligado.
