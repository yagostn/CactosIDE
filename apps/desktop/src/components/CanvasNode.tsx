import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Bot, FileCode2, GitBranch, Globe2, ListTodo, NotebookPen, TerminalSquare } from 'lucide-react';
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

export function CanvasNode({ data }: NodeProps) {
  const kind = data.kind as PanelKind;
  const Icon = icons[kind] ?? Bot;
  const accent = accents[kind] ?? 'var(--accent-green)';

  return (
    <article className="canvas-node" style={{ '--node-accent': accent } as React.CSSProperties}>
      <Handle type="target" position={Position.Left} className="node-handle" />
      <header className="node-header">
        <span className="node-icon"><Icon size={15} /></span>
        <span className="node-kind">{kind}</span>
        <span className="node-status" aria-label="ativo" />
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
