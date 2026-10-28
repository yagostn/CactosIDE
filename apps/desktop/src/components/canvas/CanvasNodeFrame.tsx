import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Handle, NodeResizer, NodeToolbar, Position } from '@xyflow/react';
import type { PanelKind } from '@cactos-ide/shared-types';
import { Copy, ExternalLink, GitFork, Maximize2, MessageSquare, Minimize2, Trash2 } from 'lucide-react';
import { PANEL_META } from './model/canvas-model';
import { useCanvasActions } from './CanvasContext';
import { NodeComments, type NodeComment } from './NodeComments';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem } from '../shared/Menu';

type FrameProps = {
  id: string;
  kind: PanelKind;
  title: string;
  selected: boolean;
  icon: ReactNode;
  /** Estado compacto ao lado do título (ponto + texto). */
  status?: ReactNode;
  /** Itens extras do menu "⋯" do nó. */
  menu?: (close: () => void) => ReactNode;
  /** Ação principal "Abrir/Expandir" da barra contextual, quando o tipo tem uma ferramenta equivalente. */
  onOpen?: { label: string; run: () => void };
  comments?: NodeComment[];
  resizable?: boolean;
  /** Corpo sem padding e sem arrastar (terminais, webviews, editores). */
  interactive?: boolean;
  children: ReactNode;
};

/**
 * Moldura comum de todos os nós: cabeçalho que arrasta, título editável, redimensionamento nas bordas e
 * cantos com mínimos por tipo, barra contextual (só quando UM nó está selecionado) e conexões visuais.
 */
export function CanvasNodeFrame({ id, kind, title, selected, icon, status, menu, onOpen, comments = [], resizable = true, interactive = true, children }: FrameProps) {
  const actions = useCanvasActions();
  const meta = PANEL_META[kind];
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);
  const expanded = Boolean(actions.expandedIds?.includes(id));
  const single = selected && actions.selectedCount === 1;

  const toggleExpanded = () => actions.toggleExpand?.(id);
  const connecting = actions.connectingFrom !== null;
  const isSource = actions.connectingFrom === id;

  useEffect(() => {
    if (editing) {
      setDraft(title);
      inputRef.current?.select();
    }
  }, [editing, title]);

  const commitTitle = () => {
    const next = draft.trim().slice(0, 80);
    setEditing(false);
    if (next && next !== title) actions.updateNode(id, { title: next });
  };

  return (
    <div className="cv-node" data-kind={kind} data-selected={selected || undefined} data-connecting={connecting || undefined} data-source={isSource || undefined}>
      {resizable && <NodeResizer isVisible={selected} minWidth={meta.minWidth} minHeight={meta.minHeight} maxWidth={4000} maxHeight={4000} lineClassName="cv-resize-line" handleClassName="cv-resize-handle" onResizeEnd={() => actions.commit()} />}
      <NodeToolbar isVisible={single} position={Position.Top} offset={10} className="cv-context-toolbar">
        <div role="toolbar" aria-label={`Ações de ${title}`} className="cv-toolbar-inner">
          <IconButton label="Conectar a outro painel (conexão visual)" size="sm" onClick={() => actions.beginConnect(id)}><GitFork size={14} aria-hidden /></IconButton>
          <Menu
            label={`Comentários de ${title}`}
            width={300}
            trigger={({ open, toggle, ref, menuId }) => (
              <IconButton ref={ref} label={comments.length ? `Comentários (${comments.length})` : 'Comentar'} size="sm" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><MessageSquare size={14} aria-hidden />{comments.length > 0 && <span className="cv-badge-count">{comments.length}</span>}</IconButton>
            )}
          >
            {() => <NodeComments comments={comments} onChange={(next) => actions.updateNode(id, { data: { comments: next } })} />}
          </Menu>
          <IconButton label={expanded ? 'Restaurar tamanho' : 'Ampliar painel'} size="sm" onClick={toggleExpanded}>{expanded ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}</IconButton>
          {onOpen && <IconButton label={onOpen.label} size="sm" onClick={onOpen.run}><ExternalLink size={14} aria-hidden /></IconButton>}
          <IconButton label="Duplicar" size="sm" onClick={() => actions.duplicateNode(id)}><Copy size={14} aria-hidden /></IconButton>
          <span className="cv-toolbar-sep" />
          <IconButton label="Excluir painel" size="sm" onClick={() => actions.removeNode(id)}><Trash2 size={14} aria-hidden /></IconButton>
        </div>
      </NodeToolbar>
      <Handle id="in" type="target" position={Position.Left} className="cv-handle" isConnectable />
      <Handle id="out" type="source" position={Position.Right} className="cv-handle" isConnectable />
      <header className="cv-node-head">
        <span className="cv-node-icon" aria-hidden>{icon}</span>
        {editing ? (
          <input
            ref={inputRef}
            className="cv-node-title-input nodrag"
            aria-label="Título do painel"
            value={draft}
            maxLength={80}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitTitle();
              if (event.key === 'Escape') setEditing(false);
              event.stopPropagation();
            }}
            onBlur={commitTitle}
            autoFocus
          />
        ) : (
          <strong className="cv-node-title" title={`${title} (duplo clique renomeia)`} onDoubleClick={() => setEditing(true)}>{title}</strong>
        )}
        {status && <span className="cv-node-status">{status}</span>}
        <span className="ds-spacer" />
        <Menu
          label={`Opções de ${title}`}
          align="end"
          width={220}
          trigger={({ open, toggle, ref, menuId }) => (
            <button ref={ref} type="button" className="cv-node-more nodrag" aria-label={`Opções de ${title}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}>⋯</button>
          )}
        >
          {(close) => (
            <>
              <MenuItem onSelect={() => { close(); setEditing(true); }}>Renomear</MenuItem>
              <MenuItem onSelect={() => { close(); toggleExpanded(); }}>{expanded ? 'Restaurar tamanho' : 'Ampliar painel'}</MenuItem>
              <MenuItem onSelect={() => { close(); actions.duplicateNode(id); }}>Duplicar</MenuItem>
              <MenuItem onSelect={() => { close(); actions.reorderNode(id, 'front'); }}>Trazer para frente</MenuItem>
              <MenuItem onSelect={() => { close(); actions.reorderNode(id, 'back'); }}>Enviar para trás</MenuItem>
              {menu?.(close)}
              <MenuItem onSelect={() => { close(); actions.removeNode(id); }}>Excluir…</MenuItem>
            </>
          )}
        </Menu>
      </header>
      <div className={`cv-node-body${interactive ? ' nodrag nowheel nopan' : ''}`}>{children}</div>
    </div>
  );
}
