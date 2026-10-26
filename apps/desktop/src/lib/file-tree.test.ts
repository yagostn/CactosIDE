import { describe, expect, it } from 'vitest';
import { flattenTree, uniqueCopyName, validateEntryName, type DirState } from './file-tree';

const dir = (...names: Array<[string, 'file' | 'directory']>): DirState => ({
  loading: false,
  error: null,
  entries: names.map(([relativePath, kind]) => ({ name: relativePath.split('/').pop()!, relativePath, kind, size: 0 })),
});

describe('árvore de arquivos', () => {
  it('expande vários ramos inline com indentação progressiva, sem trocar a listagem', () => {
    const dirs = new Map<string, DirState>([
      ['', dir(['.github', 'directory'], ['src', 'directory'], ['README.md', 'file'])],
      ['.github', dir(['.github/workflows', 'directory'])],
      ['.github/workflows', dir(['.github/workflows/ci.yml', 'file'], ['.github/workflows/release.yml', 'file'])],
      ['src', dir(['src/app.ts', 'file'])],
    ]);
    const rows = flattenTree(dirs, new Set(['.github', '.github/workflows', 'src']), { showHidden: true });
    const entries = rows.filter((row) => row.kind === 'entry');
    expect(entries.map((row) => row.kind === 'entry' && `${row.depth}:${row.path}`)).toEqual([
      '0:.github', '1:.github/workflows', '2:.github/workflows/ci.yml', '2:.github/workflows/release.yml', '0:src', '1:src/app.ts', '0:README.md',
    ]);
    const collapsed = flattenTree(dirs, new Set(['src']), { showHidden: true }).filter((row) => row.kind === 'entry');
    expect(collapsed.map((row) => row.kind === 'entry' && row.path)).toEqual(['.github', 'src', 'src/app.ts', 'README.md']);
  });

  it('oculta arquivos ocultos e ignorados quando pedido e mostra estados de erro/vazio/carregando', () => {
    const dirs = new Map<string, DirState>([
      ['', dir(['.env', 'file'], ['dist', 'directory'], ['a.ts', 'file'])],
      ['dist', { entries: [], loading: false, error: null }],
    ]);
    const rows = flattenTree(dirs, new Set(['dist']), { showHidden: false, hidden: new Set(['dist']) });
    expect(rows.map((row) => (row.kind === 'entry' ? row.path : row.kind))).toEqual(['a.ts']);
    const withStates = flattenTree(new Map<string, DirState>([['', dir(['pasta', 'directory'])], ['pasta', { entries: null, loading: true, error: null }]]), new Set(['pasta']), { showHidden: true });
    expect(withStates.some((row) => row.kind === 'status' && row.text === 'Carregando…')).toBe(true);
    const failed = flattenTree(new Map<string, DirState>([['', { entries: null, loading: false, error: 'sem permissão' }]]), new Set(), { showHidden: true });
    expect(failed[0]).toMatchObject({ kind: 'status', tone: 'error' });
    const empty = flattenTree(new Map<string, DirState>([['', { entries: [], loading: false, error: null }]]), new Set(), { showHidden: true });
    expect(empty[0]).toMatchObject({ text: 'Pasta vazia' });
  });

  it('insere a linha de rascunho para novo arquivo/pasta no diretório alvo', () => {
    const dirs = new Map<string, DirState>([['', dir(['src', 'directory'])], ['src', dir(['src/a.ts', 'file'])]]);
    const rows = flattenTree(dirs, new Set(['src']), { showHidden: true, draft: { parent: 'src', kind: 'file' } });
    expect(rows.map((row) => row.kind)).toEqual(['entry', 'draft', 'entry']);
  });

  it('valida nomes e gera cópias sem colisão', () => {
    const siblings = new Set(['a.txt', 'a cópia.txt']);
    expect(validateEntryName('novo arquivo.md', siblings)).toBeNull();
    expect(validateEntryName('a.txt', siblings)).toMatch(/Já existe/);
    expect(validateEntryName('a.txt', siblings, 'a.txt')).toBeNull();
    expect(validateEntryName('x/y', siblings)).toMatch(/barras/);
    expect(validateEntryName('..', siblings)).toBeTruthy();
    expect(uniqueCopyName('a.txt', siblings)).toBe('a cópia 2.txt');
    expect(uniqueCopyName('Makefile', new Set())).toBe('Makefile cópia');
  });
});
