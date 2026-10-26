/**
 * Markdown mínimo e seguro para respostas de agentes. Nunca interpreta HTML: tudo vira texto,
 * e apenas links http(s) são clicáveis.
 */
export type Inline = { kind: 'text' | 'code' | 'bold' | 'link'; text: string; href?: string };
export type Block =
  | { kind: 'paragraph'; inline: Inline[] }
  | { kind: 'heading'; level: 1 | 2 | 3; inline: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; lang: string; text: string };

const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/;
const TOKEN = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    const match = TOKEN.exec(rest);
    if (!match) { out.push({ kind: 'text', text: rest }); break; }
    if (match.index > 0) out.push({ kind: 'text', text: rest.slice(0, match.index) });
    const token = match[0];
    if (match[1]) out.push({ kind: 'code', text: token.slice(1, -1) });
    else if (match[2]) out.push({ kind: 'bold', text: token.slice(2, -2) });
    else {
      const link = LINK.exec(token);
      out.push(link ? { kind: 'link', text: link[1], href: link[2] } : { kind: 'text', text: token });
    }
    rest = rest.slice(match.index + token.length);
  }
  return out;
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', inline: parseInline(paragraph.join('\n')) });
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fence = /^```\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index])) { body.push(lines[index]); index += 1; }
      blocks.push({ kind: 'code', lang: fence[1], text: body.join('\n') });
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) { flush(); blocks.push({ kind: 'heading', level: heading[1].length as 1 | 2 | 3, inline: parseInline(heading[2]) }); continue; }
    const item = /^\s*(?:([-*])|(\d+)\.)\s+(.+)$/.exec(line);
    if (item) {
      flush();
      const ordered = Boolean(item[2]);
      const items: Inline[][] = [parseInline(item[3])];
      while (index + 1 < lines.length) {
        const next = /^\s*(?:([-*])|(\d+)\.)\s+(.+)$/.exec(lines[index + 1]);
        if (!next || Boolean(next[2]) !== ordered) break;
        items.push(parseInline(next[3]));
        index += 1;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    paragraph.push(line);
  }
  flush();
  return blocks;
}
