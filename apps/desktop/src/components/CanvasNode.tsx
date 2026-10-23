import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Bot, FileCode2, GitBranch, Globe2, ListTodo, NotebookPen, TerminalSquare, X } from 'lucide-react';
import type { PanelKind } from '@workflow-ide/shared-types';

const icons: Record<PanelKind, typeof Bot> = {
  agent: Bot,
  terminal: TerminalSquare,
  editor: FileCode2,
  note: NotebookPen,
  git: GitBranch,
  browser: Globe2,
  tasks: ListTodo,
};

const accents: Record<PanelKind, string> = {
  agent: 'var(--accent-green)',
  terminal: 'var(--accent-amber)',
  editor: 'var(--accent-blue)',
  note: 'var(--accent-yellow)',
  git: 'var(--accent-purple)',
  browser: 'var(--accent-cyan)',
  tasks: 'var(--accent-pink)',
};

export function CanvasNode({ data, id }: NodeProps) {
  const kind = (data.kind as PanelKind) ?? 'note';
  const Icon = icons[kind] ?? Bot;
  const accent = accents[kind] ?? 'var(--accent-green)';

  const handleDelete = (event: React.MouseEvent) => {
    event.stopPropagation();
    if (typeof data.onDelete === 'function') {
      (data.onDelete as (nodeId: string) => void)(id);
    }
  };

  return (
    <article className="canvas-node" style={{ '--node-accent': accent } as React.CSSProperties}>
      <Handle type="target" position={Position.Left} className="node-handle" />
      <header className="node-header">
        <span className="node-icon"><Icon size={15} /></span>
        <span className="node-kind">{kind}</span>
        <span className="node-status" aria-label="ativo" />
        {typeof data.onDelete === 'function' && (
          <button
            type="button"
            onClick={handleDelete}
            style={{
              marginLeft: 'auto',
              background: 'transparent',
              border: 0,
              color: '#888',
              cursor: 'pointer',
              padding: '2px',
              display: 'flex',
              alignItems: 'center',
              borderRadius: '3px',
            }}
            title="Remover nó do canvas"
            aria-label="Remover nó"
          >
            <X size={12} />
          </button>
        )}
      </header>
      <div className="node-body">
        <strong>{String(data.title)}</strong>
        <p>{String(data.description ?? 'Painel pronto para conectar ao workspace.')}</p>
      </div>
      <footer className="node-footer">
        <span>{String(data.meta ?? 'Workspace local')}</span>
        <span className="node-menu">•••</span>
      </footer>
      <Handle type="source" position={Position.Right} className="node-handle" />
    </article>
  );
}
