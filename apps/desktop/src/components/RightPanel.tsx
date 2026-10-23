import { ChevronRight, FileCode2, FolderTree, GitBranch, Globe2, ListTodo, NotebookPen, TerminalSquare, X } from 'lucide-react';

const tools = [
  ['Editor', FileCode2], ['Explorer', FolderTree], ['Terminal', TerminalSquare], ['Git', GitBranch], ['Agents', FileCode2], ['Browser', Globe2], ['Notes', NotebookPen], ['Tasks', ListTodo],
] as const;

export function RightPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return <aside className="right-panel">
    <header className="panel-titlebar"><div><span className="eyebrow">INSPECTOR</span><h2>Workspace</h2></div><button className="icon-button" onClick={onClose} aria-label="Fechar painel"><X size={16} /></button></header>
    <section className="inspector-section"><div className="section-label"><span>ACESSO RÁPIDO</span></div>{tools.map(([label, Icon]) => <button className="quick-tool" key={label}><Icon size={15} /><span>{label}</span><ChevronRight size={14} /></button>)}</section>
    <section className="inspector-section"><div className="section-label"><span>ESTADO</span></div><div className="state-card"><span className="status-dot green" />Canvas sincronizado<div className="muted-text">Layout salvo há poucos segundos</div></div></section>
  </aside>;
}
