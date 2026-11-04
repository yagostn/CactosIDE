import { describe, expect, it } from 'vitest';
import { SAMPLES, tokenize } from './code-tokens';

const kinds = (code: string, language: 'ts' | 'json' | 'python') => new Set(tokenize(code, language).map((token) => token.kind));

describe('tokenize', () => {
  it('colore comentário, texto, número, palavra-chave e função em TypeScript', () => {
    const tokens = tokenize("// oi\nconst x = soma(1, 'a');", 'ts');
    expect(tokens.find((t) => t.kind === 'comment')?.text).toBe('// oi');
    expect(tokens.find((t) => t.kind === 'keyword')?.text).toBe('const');
    expect(tokens.find((t) => t.kind === 'function')?.text).toBe('soma');
    expect(tokens.find((t) => t.kind === 'number')?.text).toBe('1');
    expect(tokens.find((t) => t.kind === 'string')?.text).toBe("'a'");
  });
  it('reconstrói exatamente o texto original (nada some)', () => {
    for (const sample of Object.values(SAMPLES)) {
      const language = Object.entries(SAMPLES).find(([, value]) => value === sample)![0] as 'ts' | 'json' | 'python';
      expect(tokenize(sample.code, language).map((token) => token.text).join('')).toBe(sample.code);
    }
  });
  it('JSON não trata // como comentário e Python usa #', () => {
    expect(kinds('{"a": "// x"}', 'json').has('comment')).toBe(false);
    expect(kinds('# nota\nx = 1', 'python').has('comment')).toBe(true);
  });
  it('os exemplos usam todas as categorias de cor (não é um texto branco)', () => {
    expect(kinds(SAMPLES.ts.code, 'ts')).toEqual(new Set(['comment', 'string', 'keyword', 'number', 'function', 'plain']));
    expect(kinds(SAMPLES.python.code, 'python').has('keyword')).toBe(true);
  });
});
