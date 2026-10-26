type LineLike = { isWrapped: boolean; translateToString: (trimRight?: boolean) => string };

/**
 * Texto do buffer do xterm (histórico + tela) sem formatação: linhas quebradas pelo terminal são
 * reunidas, espaços à direita removidos e linhas vazias do final descartadas.
 */
export function bufferToText(length: number, getLine: (index: number) => LineLike | undefined): string {
  const rows: string[] = [];
  for (let index = 0; index < length; index += 1) {
    const line = getLine(index);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && rows.length > 0) rows[rows.length - 1] += text;
    else rows.push(text);
  }
  while (rows.length > 0 && rows[rows.length - 1] === '') rows.pop();
  return rows.join('\n');
}

export type TerminalHandle = { readOutput: () => string };
