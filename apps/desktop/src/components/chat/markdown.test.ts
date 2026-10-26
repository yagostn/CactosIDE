import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown } from './markdown';

describe('markdown seguro das respostas', () => {
  it('reconhece código, negrito e somente links http(s)', () => {
    expect(parseInline('use `pnpm test` e **cuidado** em [docs](https://x.dev/a)')).toEqual([
      { kind: 'text', text: 'use ' }, { kind: 'code', text: 'pnpm test' }, { kind: 'text', text: ' e ' }, { kind: 'bold', text: 'cuidado' },
      { kind: 'text', text: ' em ' }, { kind: 'link', text: 'docs', href: 'https://x.dev/a' },
    ]);
    expect(parseInline('[xss](javascript:alert(1))')).toEqual([{ kind: 'text', text: '[xss](javascript:alert(1))' }]);
  });

  it('nunca interpreta HTML: tags permanecem texto', () => {
    expect(parseMarkdown('<img src=x onerror=alert(1)>')).toEqual([{ kind: 'paragraph', inline: [{ kind: 'text', text: '<img src=x onerror=alert(1)>' }] }]);
  });

  it('blocos de código preservam o conteúdo literal e a linguagem, inclusive sem fechamento', () => {
    const blocks = parseMarkdown('antes\n```ts\nconst a = `x`;\n**não negrito**\n```\ndepois');
    expect(blocks.map((block) => block.kind)).toEqual(['paragraph', 'code', 'paragraph']);
    expect(blocks[1]).toEqual({ kind: 'code', lang: 'ts', text: 'const a = `x`;\n**não negrito**' });
    expect(parseMarkdown('```\nsem fim')[0]).toEqual({ kind: 'code', lang: '', text: 'sem fim' });
  });

  it('listas, títulos e parágrafos separados por linha em branco', () => {
    const blocks = parseMarkdown('# Título\n\n- a\n- b\n\n1. um\n2. dois\n\nfim');
    expect(blocks.map((block) => block.kind)).toEqual(['heading', 'list', 'list', 'paragraph']);
    expect(blocks[1]).toMatchObject({ ordered: false, items: [[{ text: 'a' }], [{ text: 'b' }]] });
    expect(blocks[2]).toMatchObject({ ordered: true });
  });
});
