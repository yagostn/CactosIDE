import type { IBufferLine, ILink, ILinkProvider, Terminal } from '@xterm/xterm';

const URL_PATTERN = /https?:\/\/[^\s<>"'`\\^{}|]+/gi;
const TRAILING = /[.,;:!?)\]}'"]+$/;

export type FoundLink = { url: string; start: number; end: number };

/** URLs http(s) de um texto, sem pontuação final solta ("veja http://x.com/a." → sem o ponto) e sem credenciais. */
export function findUrls(text: string): FoundLink[] {
  const links: FoundLink[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    let url = match[0];
    // Parêntese de fechamento só pertence à URL se ela tiver o de abertura (ex.: wikipedia).
    while (TRAILING.test(url)) {
      const last = url.at(-1)!;
      if (last === ')' && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) break;
      url = url.slice(0, -1);
    }
    try {
      const parsed = new URL(url);
      if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || !parsed.hostname) continue;
    } catch {
      continue;
    }
    const start = match.index ?? 0;
    links.push({ url, start, end: start + url.length });
  }
  return links;
}

/** Posição (1-based, como o xterm) do caractere `offset` de uma linha lógica formada por linhas físicas encadeadas. */
function positionOf(offset: number, segments: Array<{ y: number; length: number }>): { x: number; y: number } {
  let remaining = offset;
  for (const segment of segments) {
    if (remaining < segment.length) return { x: remaining + 1, y: segment.y };
    remaining -= segment.length;
  }
  const last = segments[segments.length - 1];
  return { x: last.length + 1, y: last.y };
}

/**
 * Torna URLs do terminal clicáveis (inclusive as quebradas em várias linhas). O clique chama `open`, que deve
 * abrir o navegador padrão; nada é executado e só http(s) é aceito.
 */
export function createLinkProvider(terminal: Terminal, open: (url: string) => void): ILinkProvider {
  return {
    provideLinks(bufferLineNumber, callback) {
      const buffer = terminal.buffer.active;
      const lineAt = (y: number): IBufferLine | undefined => buffer.getLine(y - 1);
      let first = bufferLineNumber;
      while (first > 1 && lineAt(first)?.isWrapped) first -= 1;
      const segments: Array<{ y: number; length: number }> = [];
      let text = '';
      for (let y = first; ; y += 1) {
        const line = lineAt(y);
        if (!line) break;
        const next = lineAt(y + 1);
        const part = line.translateToString(!next?.isWrapped);
        segments.push({ y, length: part.length });
        text += part;
        if (!next?.isWrapped) break;
      }
      const links: ILink[] = findUrls(text).map(({ url, start, end }) => ({
        text: url,
        range: { start: positionOf(start, segments), end: positionOf(end - 1, segments) },
        decorations: { pointerCursor: true, underline: true },
        activate: (event) => {
          if (event.button === 0 || event.type === 'click' || event.type === 'mouseup') open(url);
        },
      }));
      callback(links.filter((link) => link.range.start.y <= bufferLineNumber && link.range.end.y >= bufferLineNumber));
    },
  };
}
