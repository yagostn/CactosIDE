export type TokenKind = 'comment' | 'string' | 'keyword' | 'number' | 'function' | 'plain';
export type CodeLanguage = 'ts' | 'json' | 'python';

const KEYWORDS: Record<CodeLanguage, string> = {
  ts: 'const|let|var|function|return|if|else|for|while|import|from|export|async|await|type|interface|new|class|true|false|null|undefined',
  json: 'true|false|null',
  python: 'def|class|return|if|elif|else|for|while|import|from|as|with|lambda|True|False|None|in|not|and|or|async|await',
};
const COMMENT: Record<CodeLanguage, string> = { ts: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/', json: '(?!)', python: '#[^\\n]*' };

/** Tokenizador mínimo só para a prévia (o editor real usa o Monaco). Cobre comentário, texto, número, palavra-chave e chamada de função. */
export function tokenize(code: string, language: CodeLanguage): Array<{ kind: TokenKind; text: string }> {
  const pattern = new RegExp(
    `(${COMMENT[language]})|("(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)|(\\b\\d+(?:\\.\\d+)?\\b)|\\b(${KEYWORDS[language]})\\b|([A-Za-z_$][\\w$]*)(?=\\()`,
    'g',
  );
  const out: Array<{ kind: TokenKind; text: string }> = [];
  let last = 0;
  for (const match of code.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ kind: 'plain', text: code.slice(last, index) });
    const kind: TokenKind = match[1] ? 'comment' : match[2] ? 'string' : match[3] ? 'number' : match[4] ? 'keyword' : 'function';
    out.push({ kind, text: match[0] });
    last = index + match[0].length;
  }
  if (last < code.length) out.push({ kind: 'plain', text: code.slice(last) });
  return out;
}

export const SAMPLES: Record<CodeLanguage, { label: string; code: string }> = {
  ts: { label: 'TypeScript', code: "// Saudação com validação\nexport async function saudacao(nome?: string) {\n  if (!nome || nome.length === 0) return 'Olá!';\n  const total = await contar(nome, 3);\n  return `Olá, ${nome}! (${total}) => ligaduras`;\n}" },
  json: { label: 'JSON', code: '{\n  "name": "cactos-ide",\n  "version": "1.0.0",\n  "private": true,\n  "workspaces": ["apps/*"]\n}' },
  python: { label: 'Python', code: '# Soma dos pares\ndef somar_pares(valores):\n    total = 0\n    for n in valores:\n        if n % 2 == 0:\n            total += n\n    return total\n\nprint("pronto", somar_pares([1, 2, 3, 4]))' },
};
