import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Link2 } from 'lucide-react';
import type { StatusBadge } from '../../lib/git-status-map';
import type { TreeRow } from '../../lib/file-tree';
import { fileIcon, folderIcon } from './file-icons';

type EntryRow = Extract<TreeRow, { kind: 'entry' }>;

type FileTreeNodeProps = {
  row: TreeRow;
  selected: boolean;
  badge: StatusBadge | null;
  ignored: boolean;
  renaming: boolean;
  onSelect: (path: string) => void;
  onToggle: (path: string) => void;
  onOpen: (path: string) => void;
  onContextMenu: (event: React.MouseEvent, path: string | null) => void;
  onCommitRename: (path: string, name: string) => void;
  onCancelRename: () => void;
  onCommitDraft: (parent: string, kind: 'file' | 'folder', name: string) => void;
  onCancelDraft: () => void;
  validate: (name: string, parent: string, current?: string) => string | null;
};

const INDENT = 14;

function Guides({ depth }: { depth: number }) {
  return (
    <>
      {Array.from({ length: depth }, (_, index) => (
        <span key={index} className="cx-guide" aria-hidden />
      ))}
    </>
  );
}

function InlineName({ initial, depth, kind, onCommit, onCancel, validate }: { initial: string; depth: number; kind: 'file' | 'folder' | 'rename'; onCommit: (name: string) => void; onCancel: () => void; validate: (name: string) => string | null }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const error = value === initial && kind === 'rename' ? null : value ? validate(value) : null;
  useEffect(() => {
    ref.current?.focus();
    if (kind === 'rename') {
      const dot = initial.lastIndexOf('.');
      ref.current?.setSelectionRange(0, dot > 0 ? dot : initial.length);
    }
  }, [initial, kind]);
  return (
    <div className="cx-tree-row cx-tree-row--draft" style={{ paddingLeft: 6 }}>
      <Guides depth={depth} />
      <span className="cx-tree-chevron" />
      <input
        ref={ref}
        className="cx-tree-input"
        value={value}
        aria-label={kind === 'folder' ? 'Nome da nova pasta' : kind === 'file' ? 'Nome do novo arquivo' : 'Novo nome'}
        aria-invalid={Boolean(error)}
        title={error ?? undefined}
        data-invalid={error ? true : undefined}
        spellCheck={false}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => onCancel()}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') onCancel();
          else if (event.key === 'Enter' && value.trim() && !validate(value) && !(kind === 'rename' && value === initial)) onCommit(value.trim());
          else if (event.key === 'Enter' && kind === 'rename' && value === initial) onCancel();
        }}
      />
      {error && <span className="cx-tree-error" role="alert">{error}</span>}
    </div>
  );
}

export function FileTreeNode({ row, selected, badge, ignored, renaming, onSelect, onToggle, onOpen, onContextMenu, onCommitRename, onCancelRename, onCommitDraft, onCancelDraft, validate }: FileTreeNodeProps) {
  if (row.kind === 'status')
    return (
      <div className={`cx-tree-status cx-tree-status--${row.tone}`} style={{ paddingLeft: 6 + (row.depth + 1) * INDENT + 6 }} role={row.tone === 'error' ? 'alert' : 'status'}>
        {row.text === 'Carregando…' && <Loader2 size={11} className="cx-spin" aria-hidden />} {row.text}
      </div>
    );
  if (row.kind === 'draft')
    return <InlineName initial="" depth={row.depth} kind={row.draftKind} onCommit={(name) => onCommitDraft(row.parent, row.draftKind, name)} onCancel={onCancelDraft} validate={(name) => validate(name, row.parent)} />;

  const entry: EntryRow = row;
  if (renaming)
    return <InlineName initial={entry.name} depth={entry.depth} kind="rename" onCommit={(name) => onCommitRename(entry.path, name)} onCancel={onCancelRename} validate={(name) => validate(name, entry.path.split('/').slice(0, -1).join('/'), entry.name)} />;

  const Icon = entry.directory ? folderIcon(entry.expanded) : fileIcon(entry.name).Icon;
  // Na árvore, só as pastas recebem destaque verde; os ícones de arquivo seguem o tom neutro.
  const tone = entry.directory ? 'folder' : 'muted';
  return (
    <div
      role="treeitem"
      aria-level={entry.depth + 1}
      aria-expanded={entry.directory ? entry.expanded : undefined}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      data-path={entry.path}
      data-selected={selected || undefined}
      data-ignored={ignored || undefined}
      className="cx-tree-row"
      style={{ paddingLeft: 6 }}
      title={`${entry.path}${entry.symlink ? ' (link simbólico)' : ''}`}
      onClick={() => {
        onSelect(entry.path);
        if (entry.directory) onToggle(entry.path);
        else if (!entry.symlink) onOpen(entry.path);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onSelect(entry.path);
        onContextMenu(event, entry.path);
      }}
    >
      <Guides depth={entry.depth} />
      <span className="cx-tree-chevron" aria-hidden>
        {entry.directory && (entry.loading ? <Loader2 size={12} className="cx-spin" /> : entry.expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
      </span>
      <Icon size={14} className={`cx-ficon cx-ficon--${tone}`} aria-hidden />
      <span className="cx-tree-name cx-truncate">{entry.name}</span>
      {entry.symlink && <Link2 size={11} className="cx-tree-link" aria-label="Link simbólico" />}
      {badge && (
        <span className="cx-git-badge" data-tone={badge.tone} data-staged={badge.staged || undefined} title={badge.label} aria-label={badge.label}>
          {badge.letter}
        </span>
      )}
    </div>
  );
}
