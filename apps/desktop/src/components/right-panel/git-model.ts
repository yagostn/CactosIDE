import { changeKinds, type ChangeKind, type GitChange, type StatusBadge } from '../../lib/git-status-map';
import type { GitNumstat } from '../../lib/workspace-tools';

export type ChangeItem = {
  key: string;
  path: string;
  kind: ChangeKind;
  badge: StatusBadge;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
};
export type SectionId = 'conflict' | 'staged' | 'unstaged' | 'untracked';
export type ChangeSection = { id: SectionId; title: string; items: ChangeItem[] };

const TITLES: Record<SectionId, string> = { conflict: 'Conflitos', staged: 'Staged', unstaged: 'Não staged', untracked: 'Não rastreados' };
const TONES: Record<string, StatusBadge['tone']> = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'renamed', T: 'modified' };
const LABELS: Record<string, string> = { M: 'Modificado', A: 'Adicionado', D: 'Excluído', R: 'Renomeado', C: 'Copiado', T: 'Tipo alterado' };

function badgeOf(change: GitChange, kind: ChangeKind): StatusBadge {
  if (kind === 'conflict') return { letter: '!', label: 'Conflito de merge', tone: 'conflict', staged: false };
  if (kind === 'untracked') return { letter: 'U', label: 'Não rastreado', tone: 'untracked', staged: false };
  const code = kind === 'staged' ? change.indexStatus : change.worktreeStatus;
  return { letter: LABELS[code] ? code : 'M', label: `${LABELS[code] ?? 'Modificado'} (${kind === 'staged' ? 'staged' : 'não staged'})`, tone: TONES[code] ?? 'modified', staged: kind === 'staged' };
}

/** Separa as alterações reais em Conflitos, Staged, Não staged e Não rastreados (um arquivo pode estar em duas). */
export function buildChangeSections(changes: GitChange[], staged: GitNumstat[], unstaged: GitNumstat[]): ChangeSection[] {
  const counts = { staged: new Map(staged.map((entry) => [entry.path, entry])), unstaged: new Map(unstaged.map((entry) => [entry.path, entry])) };
  const sections: Record<SectionId, ChangeItem[]> = { conflict: [], staged: [], unstaged: [], untracked: [] };
  for (const change of changes) {
    const path = change.path.replace(/\/$/, '');
    for (const kind of changeKinds(change)) {
      const stat = kind === 'staged' ? counts.staged.get(path) : kind === 'unstaged' ? counts.unstaged.get(path) : undefined;
      sections[kind].push({ key: `${kind}:${path}`, path, kind, badge: badgeOf(change, kind), additions: stat?.additions ?? null, deletions: stat?.deletions ?? null, binary: Boolean(stat?.binary) });
    }
  }
  return (Object.keys(sections) as SectionId[])
    .map((id) => ({ id, title: TITLES[id], items: sections[id].sort((a, b) => a.path.localeCompare(b.path)) }))
    .filter((section) => section.items.length > 0);
}

export const matchesQuery = (item: ChangeItem, query: string) => !query.trim() || item.path.toLowerCase().includes(query.trim().toLowerCase());

export type ChangeRow =
  | { kind: 'folder'; key: string; path: string; name: string; depth: number; count: number; collapsed: boolean }
  | { kind: 'item'; key: string; item: ChangeItem; depth: number };

/** Lista plana ou árvore (pastas recolhíveis) a partir dos itens de uma seção. */
export function buildRows(items: ChangeItem[], asTree: boolean, collapsed: Set<string>): ChangeRow[] {
  if (!asTree) return items.map((item) => ({ kind: 'item', key: item.key, item, depth: 0 }));
  const rows: ChangeRow[] = [];
  const emitted = new Set<string>();
  for (const item of items) {
    const parts = item.path.split('/');
    let hidden = false;
    for (let depth = 0; depth < parts.length - 1; depth += 1) {
      const folder = parts.slice(0, depth + 1).join('/');
      const folderKey = `${item.kind}:${folder}`;
      if (hidden) break;
      if (!emitted.has(folderKey)) {
        emitted.add(folderKey);
        rows.push({ kind: 'folder', key: `folder:${folderKey}`, path: folder, name: parts[depth], depth, count: items.filter((other) => other.path.startsWith(`${folder}/`)).length, collapsed: collapsed.has(folderKey) });
      }
      if (collapsed.has(folderKey)) hidden = true;
    }
    if (!hidden) rows.push({ kind: 'item', key: item.key, item, depth: parts.length - 1 });
  }
  return rows;
}

export type BranchState =
  | { type: 'normal'; branch: string }
  | { type: 'detached' }
  | { type: 'no-commits'; branch: string };

/** Interpreta o cabeçalho de branch do `git status` (inclui repositório sem commits e HEAD desanexado). */
export function branchState(branch: string | undefined): BranchState {
  if (!branch || branch === 'HEAD' || branch.startsWith('HEAD (')) return { type: 'detached' };
  const noCommits = branch.match(/^No commits yet on (.+)$/) ?? branch.match(/^Initial commit on (.+)$/);
  if (noCommits) return { type: 'no-commits', branch: noCommits[1] };
  return { type: 'normal', branch };
}
