/** Resposta a uma mensagem: o trecho citado segue junto no texto enviado ao agente e é separado de volta na tela. */
export type ReplyTarget = { lineId: string; author: string; text: string };

const HEADER = /^Em resposta à mensagem anterior de (.+):\n/;
const QUOTE_LIMIT = 600;

export function formatReply(target: ReplyTarget, body: string): string {
  const full = target.text.trim();
  const quote = full.length > QUOTE_LIMIT ? `${full.slice(0, QUOTE_LIMIT).trimEnd()}…` : full;
  return `Em resposta à mensagem anterior de ${target.author}:\n${quote.split('\n').map((line) => `> ${line}`).join('\n')}\n\n${body}`;
}

export function parseReply(text: string): { author: string; quote: string; body: string } | null {
  const header = HEADER.exec(text);
  if (!header) return null;
  const lines = text.slice(header[0].length).split('\n');
  let end = 0;
  while (end < lines.length && lines[end].startsWith('> ')) end += 1;
  if (!end) return null;
  return { author: header[1], quote: lines.slice(0, end).map((line) => line.slice(2)).join('\n'), body: lines.slice(end).join('\n').trim() };
}

/** Uma linha só, sem marcação de markdown, para o cartão de citação. */
export const replyPreview = (text: string) => text.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
