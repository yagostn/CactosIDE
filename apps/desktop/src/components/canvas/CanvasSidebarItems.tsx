import { useEffect, useRef, useState } from 'react';
import { ArrowDownUp, Copy, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Workspace } from '@cactos-ide/shared-types';
import { CANVAS_ORDER_LABEL, orderCanvases, validateCanvasName, type CanvasOrder } from '../../lib/canvas-names';
import { readJson, writeJson } from '../../lib/safe-storage';
import { SearchInput } from '../ui/Inputs';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem } from '../shared/Menu';
import { CanvasIcon } from '../shared/CanvasIcon';

type RowProps = {
  workspace: Workspace;
  siblings: Workspace[];
  active: boolean;
  onOpen: () => void;
  /** Rejeita com Error cuja mensagem é exibida inline. */
  onRename: (name: string) => Promise<void>;
  onDuplicate: () => void;
  onDelete: () => void;
};

/** Linha de um canvas na sidebar: abrir, renomear inline (Enter/Esc/F2), duplicar e excluir. */
export function CanvasRow({ workspace, siblings, active, onOpen, onRename, onDuplicate, onDelete }: RowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(workspace.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setDraft(workspace.name);
      setError(null);
      inputRef.current?.select();
    }
  }, [editing, workspace.name]);

  const commit = async () => {
    const next = draft.trim();
    if (next === workspace.name) return setEditing(false);
    const problem = validateCanvasName(next, siblings, workspace.id);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await onRename(next);
      setEditing(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível renomear.');
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <div className="cv-row cv-row--edit">
        <CanvasIcon size={13} />
        <div className="cv-row-field">
          <input
            ref={inputRef}
            autoFocus
            aria-label={`Novo nome de ${workspace.name}`}
            aria-invalid={error ? true : undefined}
            value={draft}
            disabled={busy}
            onChange={(event) => { setDraft(event.target.value); setError(null); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') { event.preventDefault(); void commit(); }
              if (event.key === 'Escape') { event.preventDefault(); setEditing(false); }
            }}
            onBlur={() => !busy && setEditing(false)}
          />
          {error && <small role="alert">{error}</small>}
        </div>
      </div>
    );
  }

  return (
    <div className="cv-row" data-active={active || undefined} onKeyDown={(event) => { if (event.key === 'F2') { event.preventDefault(); setEditing(true); } }}>
      <button type="button" className="cx-canvas-row" aria-current={active ? 'true' : undefined} aria-label={`Abrir ${workspace.name}`} title={`Abrir ${workspace.name} (F2 renomeia)`} onClick={onOpen} onDoubleClick={() => setEditing(true)}>
        <CanvasIcon size={13} />
        <span className="cx-truncate">{workspace.name}</span>
        {active && <span className="cv-active-dot" role="img" aria-label="Canvas ativo" />}
      </button>
      <Menu
        label={`Ações de ${workspace.name}`}
        align="end"
        width={200}
        trigger={({ open, toggle, ref, menuId }) => (
          <IconButton ref={ref} label={`Ações de ${workspace.name}`} size="sm" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><MoreHorizontal size={14} aria-hidden /></IconButton>
        )}
      >
        {(close) => (
          <>
            <MenuItem icon={<Pencil size={14} />} onSelect={() => { close(); setEditing(true); }}>Renomear</MenuItem>
            <MenuItem icon={<Copy size={14} />} onSelect={() => { close(); onDuplicate(); }}>Duplicar</MenuItem>
            <MenuItem icon={<Trash2 size={14} />} onSelect={() => { close(); onDelete(); }}>Excluir…</MenuItem>
          </>
        )}
      </Menu>
    </div>
  );
}

/** Cabeçalho do grupo "Canvas" com contador e o + que cria um canvas realmente novo. */
export function CanvasGroupHeader({ count, onCreate }: { count: number; onCreate: () => void }) {
  return (
    <div className="cx-group-label cv-group">
      <span>Canvas</span><span className="cx-count">{count}</span>
      <span className="ds-spacer" />
      <IconButton label="Novo canvas" size="sm" onClick={onCreate}><Plus size={13} aria-hidden /></IconButton>
    </div>
  );
}

const ORDER_KEY = 'cactos-ide.canvas-order.v1';
const SEARCH_THRESHOLD = 4;
const isOrder = (value: unknown): value is CanvasOrder => value === 'created' || value === 'name' || value === 'recent';

type ListProps = {
  workspaces: Workspace[];
  activeId: string | null;
  onCreate: () => void;
  onOpen: (workspace: Workspace) => void;
  onRename: (workspace: Workspace, name: string) => Promise<void>;
  onDuplicate: (workspace: Workspace) => void;
  onDelete: (workspace: Workspace) => void;
};

/** Lista de canvas do projeto: ordenar (criação, nome, recentes) e buscar quando há vários. */
export function CanvasList({ workspaces, activeId, onCreate, onOpen, onRename, onDuplicate, onDelete }: ListProps) {
  const [order, setOrder] = useState<CanvasOrder>(() => readJson<CanvasOrder>(ORDER_KEY, 'created', isOrder));
  const [query, setQuery] = useState('');
  const shown = orderCanvases(workspaces, order, query);
  const chooseOrder = (next: CanvasOrder) => { setOrder(next); writeJson(ORDER_KEY, next); };
  return (
    <div className="cx-canvas-list">
      <div className="cx-group-label cv-group">
        <span>Canvas</span><span className="cx-count">{workspaces.length}</span>
        <span className="ds-spacer" />
        <Menu
          label="Ordenar canvas"
          align="end"
          width={220}
          trigger={({ open, toggle, ref, menuId }) => (
            <IconButton ref={ref} label="Ordenar canvas" size="sm" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><ArrowDownUp size={13} aria-hidden /></IconButton>
          )}
        >
          {(close) => (
            <>
              {(Object.keys(CANVAS_ORDER_LABEL) as CanvasOrder[]).map((mode) => (
                <MenuItem key={mode} role="menuitemradio" checked={order === mode} onSelect={() => { chooseOrder(mode); close(); }}>{CANVAS_ORDER_LABEL[mode]}</MenuItem>
              ))}
            </>
          )}
        </Menu>
        <IconButton label="Novo canvas" size="sm" onClick={onCreate}><Plus size={13} aria-hidden /></IconButton>
      </div>
      {workspaces.length >= SEARCH_THRESHOLD && <SearchInput className="cv-list-search" label="Buscar canvas" value={query} onValueChange={setQuery} placeholder="Buscar canvas" />}
      {shown.map((workspace) => (
        <CanvasRow key={workspace.id} workspace={workspace} siblings={workspaces} active={workspace.id === activeId} onOpen={() => onOpen(workspace)} onRename={(name) => onRename(workspace, name)} onDuplicate={() => onDuplicate(workspace)} onDelete={() => onDelete(workspace)} />
      ))}
      {shown.length === 0 && <p className="cx-muted cx-pad" role="status">Nenhum canvas encontrado.</p>}
    </div>
  );
}
