import { describe, expect, it } from 'vitest';
import { badgeFor, buildStatusIndex, changeKinds, statusBadge, type GitChange } from './git-status-map';

const change = (path: string, indexStatus: string, worktreeStatus: string, conflicted = false): GitChange => ({ path, indexStatus, worktreeStatus, conflicted });

describe('status do Git na árvore', () => {
  it('distingue não rastreado (U) de conflito (!) e de staged/não staged', () => {
    expect(statusBadge(change('a', '?', '?'))).toMatchObject({ letter: 'U', tone: 'untracked' });
    expect(statusBadge(change('a', 'U', 'U', true))).toMatchObject({ letter: '!', tone: 'conflict' });
    expect(statusBadge(change('a', ' ', 'M'))).toMatchObject({ letter: 'M', staged: false });
    expect(statusBadge(change('a', 'A', ' '))).toMatchObject({ letter: 'A', staged: true });
    expect(statusBadge(change('a', 'M', 'M')).label).toMatch(/mais alterações não staged/);
    expect(statusBadge(change('a', ' ', 'D'))).toMatchObject({ letter: 'D', tone: 'deleted' });
  });

  it('um arquivo pode ser staged e não staged ao mesmo tempo', () => {
    expect(changeKinds(change('a', 'M', 'M'))).toEqual(['staged', 'unstaged']);
    expect(changeKinds(change('a', '?', '?'))).toEqual(['untracked']);
    expect(changeKinds(change('a', 'U', 'U', true))).toEqual(['conflict']);
  });

  it('propaga o selo de maior prioridade para as pastas e cobre pastas não rastreadas', () => {
    const index = buildStatusIndex([change('.github/workflows/ci.yml', ' ', 'M'), change('.github/workflows/novo.yml', '?', '?'), change('docs/', '?', '?'), change('src/x.ts', 'U', 'U', true)]);
    expect(index.folders.get('.github')?.tone).toBe('modified');
    expect(index.folders.get('.github/workflows')?.letter).toBe('M');
    expect(index.folders.get('src')?.tone).toBe('conflict');
    expect(badgeFor(index, 'docs/guia.md', false)?.letter).toBe('U');
    expect(badgeFor(index, 'README.md', false)).toBeNull();
    expect(badgeFor(index, '.github', true)?.tone).toBe('modified');
  });
});
