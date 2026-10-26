import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileDiff, Folder, ListChecks, Minus, Plus, Undo2 } from 'lucide-react';
import { baseName } from '../../lib/file-tree';
import { IconButton } from '../shared/IconButton';
import { VirtualList } from '../shared/VirtualList';
import { buildRows, type ChangeItem, type ChangeRow, type ChangeSection } from './git-model';
import { fileIcon } from './file-icons';

type GitChangesListProps = {
  sections: ChangeSection[];
  asTree: boolean;
  busy: boolean;
  onOpen: (item: ChangeItem) => void;
  onPreview: (item: ChangeItem) => void;
  onHunks: (item: ChangeItem) => void;
  onStage: (items: ChangeItem[]) => void;
  onUnstage: (items: ChangeItem[]) => void;
  onDiscard: (items: ChangeItem[]) => void;
};

const ROW = 26;
type SectionRow = { type: 'header'; section: ChangeSection; open: boolean } | { type: 'row'; section: ChangeSection; row: ChangeRow };

/** Seções Conflitos/Staged/Não staged/Não rastreados em uma lista virtualizada (aguenta centenas de arquivos). */
export function GitChangesList({ sections, asTree, busy, onOpen, onPreview, onHunks, onStage, onUnstage, onDiscard }: GitChangesListProps) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const rows = useMemo<SectionRow[]>(
    () =>
      sections.flatMap<SectionRow>((section) => {
        const open = !closed.has(section.id);
        const head: SectionRow = { type: 'header', section, open };
        return open ? [head, ...buildRows(section.items, asTree, collapsedFolders).map<SectionRow>((row) => ({ type: 'row', section, row }))] : [head];
      }),
    [sections, closed, asTree, collapsedFolders],
  );

  const toggle = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

  return (
    <VirtualList
      items={rows}
      rowHeight={ROW}
      label="Alterações"
      className="cx-gitlist"
      getKey={(entry) => (entry.type === 'header' ? `h:${entry.section.id}` : `${entry.section.id}:${entry.row.key}`)}
      renderRow={(entry) => {
        if (entry.type === 'header') {
          const { section, open } = entry;
          const bulk = section.id === 'staged' ? [{ label: 'Remover todos do stage', icon: <Minus size={13} aria-hidden />, run: () => onUnstage(section.items) }] : section.id === 'conflict' ? [] : [{ label: 'Adicionar todos ao stage', icon: <Plus size={13} aria-hidden />, run: () => onStage(section.items) }, { label: 'Descartar todas as alterações…', icon: <Undo2 size={13} aria-hidden />, run: () => onDiscard(section.items) }];
          return (
            <div className="cx-git-section-head">
              <button type="button" className="cx-git-section-toggle" aria-expanded={open} onClick={() => setClosed((value) => toggle(value, section.id))}>
                {open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                <span>{section.title}</span>
                <span className="cx-count">{section.items.length}</span>
              </button>
              <span className="cx-spacer" />
              {bulk.map((action) => (
                <IconButton key={action.label} label={action.label} size="sm" disabled={busy} onClick={action.run}>{action.icon}</IconButton>
              ))}
            </div>
          );
        }
        const { row, section } = entry;
        if (row.kind === 'folder') {
          const key = `${section.id}:${row.path}`;
          return (
            <button type="button" className="cx-git-row cx-git-row--folder" style={{ paddingLeft: 8 + row.depth * 12 }} aria-expanded={!row.collapsed} onClick={() => setCollapsedFolders((value) => toggle(value, key))}>
              {row.collapsed ? <ChevronRight size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
              <Folder size={13} className="cx-ficon cx-ficon--folder" aria-hidden />
              <span className="cx-truncate">{row.name}</span>
              <span className="cx-count">{row.count}</span>
            </button>
          );
        }
        const { item } = row;
        const { Icon, tone } = fileIcon(baseName(item.path));
        const directory = item.path.slice(0, Math.max(0, item.path.length - baseName(item.path).length - 1));
        return (
          <div className="cx-git-row" style={{ paddingLeft: 8 + row.depth * 12 }}>
            <button type="button" className="cx-git-row-main" title={`${item.path} — clique para abrir o diff`} onClick={() => onOpen(item)}>
              <Icon size={14} className={`cx-ficon cx-ficon--${tone}`} aria-hidden />
              <span className="cx-git-name cx-truncate">{baseName(item.path)}</span>
              {!asTree && directory && <span className="cx-git-dir cx-truncate">{directory}</span>}
            </button>
            <span className="cx-git-actions">
              {item.kind !== 'untracked' && item.kind !== 'conflict' && !item.binary && item.badge.letter !== 'D' && (
                <IconButton label={`Escolher trechos de ${item.path}`} size="sm" disabled={busy} onClick={() => onHunks(item)}><ListChecks size={13} aria-hidden /></IconButton>
              )}
              <IconButton label={`Ver diff em texto de ${item.path}`} size="sm" onClick={() => onPreview(item)}><FileDiff size={13} aria-hidden /></IconButton>
              {item.kind === 'staged' ? (
                <IconButton label={`Remover ${item.path} do stage`} size="sm" disabled={busy} onClick={() => onUnstage([item])}><Minus size={13} aria-hidden /></IconButton>
              ) : item.kind !== 'conflict' ? (
                <>
                  <IconButton label={`Descartar alterações de ${item.path}`} size="sm" disabled={busy} onClick={() => onDiscard([item])}><Undo2 size={13} aria-hidden /></IconButton>
                  <IconButton label={`Adicionar ${item.path} ao stage`} size="sm" disabled={busy} onClick={() => onStage([item])}><Plus size={13} aria-hidden /></IconButton>
                </>
              ) : null}
            </span>
            {item.binary ? <span className="cx-git-stat cx-muted">bin</span> : item.additions !== null || item.deletions !== null ? (
              <span className="cx-git-stat">
                {item.additions ? <span className="is-add">+{item.additions}</span> : null}
                {item.deletions ? <span className="is-del">−{item.deletions}</span> : null}
              </span>
            ) : null}
            <span className="cx-git-badge" data-tone={item.badge.tone} data-staged={item.badge.staged || undefined} title={item.badge.label} aria-label={item.badge.label}>{item.badge.letter}</span>
          </div>
        );
      }}
    />
  );
}
