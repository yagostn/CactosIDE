import { describe, expect, it, vi } from 'vitest';
import { createLinkProvider, findUrls } from './terminal-links';

describe('findUrls', () => {
  it('acha as URLs do Next.js e ignora texto em volta', () => {
    const urls = findUrls('- Local:        http://localhost:3000\n- Network:      http://10.144.34.165:3000').map((l) => l.url);
    expect(urls).toEqual(['http://localhost:3000', 'http://10.144.34.165:3000']);
  });
  it('tira pontuação final mas mantém parêntese balanceado', () => {
    expect(findUrls('veja https://exemplo.com/a.').map((l) => l.url)).toEqual(['https://exemplo.com/a']);
    expect(findUrls('(https://exemplo.com/x)').map((l) => l.url)).toEqual(['https://exemplo.com/x']);
    expect(findUrls('https://pt.wikipedia.org/wiki/Cacto_(planta)').map((l) => l.url)).toEqual(['https://pt.wikipedia.org/wiki/Cacto_(planta)']);
    expect(findUrls('"https://a.com/b",').map((l) => l.url)).toEqual(['https://a.com/b']);
  });
  it('só http(s) e sem credenciais embutidas', () => {
    expect(findUrls('file:///etc/passwd javascript:alert(1) ftp://x.com')).toEqual([]);
    expect(findUrls('https://user:senha@site.com/x')).toEqual([]);
  });
  it('informa a posição na linha', () => {
    expect(findUrls('ab http://x.io fim')[0]).toMatchObject({ start: 3, end: 14 });
  });
});

type FakeLine = { text: string; wrapped: boolean };
const fakeTerminal = (lines: FakeLine[]) => ({
  buffer: { active: { getLine: (index: number) => lines[index] && ({ isWrapped: lines[index].wrapped, translateToString: (trim: boolean) => (trim ? lines[index].text.trimEnd() : lines[index].text) }) } },
}) as never;

describe('createLinkProvider', () => {
  const provide = (lines: FakeLine[], y: number, open = vi.fn()) => {
    let result: Array<{ text: string; range: { start: { x: number; y: number }; end: { x: number; y: number } }; activate: (e: MouseEvent, t: string) => void }> = [];
    createLinkProvider(fakeTerminal(lines), open).provideLinks(y, (links) => { result = (links ?? []) as never; });
    return { result, open };
  };

  it('devolve o intervalo em coordenadas do xterm e abre a URL no clique', () => {
    const { result, open } = provide([{ text: '- Local:   http://localhost:3000', wrapped: false }], 1);
    expect(result).toHaveLength(1);
    expect(result[0].range).toEqual({ start: { x: 12, y: 1 }, end: { x: 32, y: 1 } });
    result[0].activate({ button: 0, type: 'click' } as MouseEvent, result[0].text);
    expect(open).toHaveBeenCalledWith('http://localhost:3000');
  });

  it('URL quebrada em duas linhas vira um único link nas duas', () => {
    const lines = [{ text: 'abc https://exemplo.com/caminho/mu', wrapped: false }, { text: 'ito/longo fim', wrapped: true }];
    const first = provide(lines, 1).result;
    const second = provide(lines, 2).result;
    expect(first[0].text).toBe('https://exemplo.com/caminho/muito/longo');
    expect(second[0].text).toBe('https://exemplo.com/caminho/muito/longo');
    expect(first[0].range.start).toEqual({ x: 5, y: 1 });
    expect(first[0].range.end).toEqual({ x: 9, y: 2 });
  });

  it('linha sem URL não devolve links', () => {
    expect(provide([{ text: 'nada aqui', wrapped: false }], 1).result).toEqual([]);
  });
});
