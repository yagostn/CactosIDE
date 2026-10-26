import type { GitStatus } from '@cactos-ide/shared-types';

export type GitChange = GitStatus['changes'][number];
export type ChangeKind = 'conflict' | 'untracked' | 'staged' | 'unstaged';

/** Um arquivo pode estar ao mesmo tempo staged e com alterações não staged. */
export function changeKinds(change: GitChange): ChangeKind[] {
  if (change.conflicted) return ['conflict'];
  if (change.indexStatus === '?' || change.worktreeStatus === '?') return ['untracked'];
  const kinds: ChangeKind[] = [];
  if (change.indexStatus !== ' ' && change.indexStatus !== '?') kinds.push('staged');
  if (change.worktreeStatus !== ' ' && change.worktreeStatus !== '?') kinds.push('unstaged');
  return kinds;
}

export type StatusBadge = { letter: string; label: string; tone: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict'; staged: boolean };

const LETTERS: Record<string, { letter: string; label: string; tone: StatusBadge['tone'] }> = {
  M: { letter: 'M', label: 'Modificado', tone: 'modified' },
  A: { letter: 'A', label: 'Adicionado', tone: 'added' },
  D: { letter: 'D', label: 'Excluído', tone: 'deleted' },
  R: { letter: 'R', label: 'Renomeado', tone: 'renamed' },
  C: { letter: 'C', label: 'Copiado', tone: 'renamed' },
  T: { letter: 'T', label: 'Tipo alterado', tone: 'modified' },
};

/** Letra exibida na árvore/lista. U = não rastreado; ! = conflito (nunca confundidos). */
export function statusBadge(change: GitChange): StatusBadge {
  if (change.conflicted) return { letter: '!', label: 'Conflito de merge', tone: 'conflict', staged: false };
  if (change.indexStatus === '?' || change.worktreeStatus === '?')
    return { letter: 'U', label: 'Não rastreado', tone: 'untracked', staged: false };
  const stagedCode = change.indexStatus !== ' ' && change.indexStatus !== '?' ? change.indexStatus : null;
  const code = stagedCode ?? change.worktreeStatus;
  const known = LETTERS[code] ?? LETTERS.M;
  const where = stagedCode ? (change.worktreeStatus !== ' ' ? 'staged, com mais alterações não staged' : 'staged') : 'não staged';
  return { ...known, label: `${known.label} (${where})`, staged: Boolean(stagedCode) };
}

const TONE_PRIORITY: StatusBadge['tone'][] = ['conflict', 'deleted', 'modified', 'renamed', 'added', 'untracked'];

export type StatusIndex = {
  files: Map<string, StatusBadge>;
  /** Pastas que contêm alterações, com a letra de maior prioridade. */
  folders: Map<string, StatusBadge>;
};

export function buildStatusIndex(changes: GitChange[]): StatusIndex {
  const files = new Map<string, StatusBadge>();
  const folders = new Map<string, StatusBadge>();
  const rank = (badge: StatusBadge) => TONE_PRIORITY.indexOf(badge.tone);
  for (const change of changes) {
    const path = change.path.replace(/\/$/, '');
    const badge = statusBadge(change);
    files.set(path, badge);
    const parts = path.split('/');
    for (let depth = 1; depth < parts.length; depth += 1) {
      const folder = parts.slice(0, depth).join('/');
      const current = folders.get(folder);
      if (!current || rank(badge) < rank(current)) folders.set(folder, badge);
    }
    // Pasta não rastreada inteira ("dir/"): a própria pasta recebe o selo.
    if (change.path.endsWith('/')) folders.set(path, badge);
  }
  return { files, folders };
}

/** Selo de um caminho considerando que pastas não rastreadas cobrem todos os filhos. */
export function badgeFor(index: StatusIndex, path: string, isDirectory: boolean): StatusBadge | null {
  const direct = isDirectory ? index.folders.get(path) : index.files.get(path);
  if (direct) return direct;
  const parts = path.split('/');
  for (let depth = parts.length - 1; depth >= 1; depth -= 1) {
    const parent = index.folders.get(parts.slice(0, depth).join('/'));
    if (parent?.tone === 'untracked') return parent;
  }
  return null;
}
