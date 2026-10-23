import { FolderKanban, History, LayoutGrid, PanelLeftClose, Plus, Settings2, TerminalSquare, UsersRound } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';
import { useIdeStore } from '../stores/ide-store';

type SidebarProps = { collapsed: boolean; onToggle: () => void; onProjectSelect: (project: Project) => void };

export function Sidebar({ collapsed, onToggle, onProjectSelect }: SidebarProps) {
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);

  return (
    <aside className={`sidebar ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <div className="brand-row">
        <div className="brand-mark">W</div>
        {!collapsed && <span className="brand-name">Workflow IDE</span>}
        <button className="icon-button sidebar-toggle" onClick={onToggle} title="Recolher sidebar" aria-label="Recolher sidebar"><PanelLeftClose size={16} /></button>
      </div>
      <nav className="primary-nav" aria-label="Navegação principal">
        <a className="nav-item active"><LayoutGrid size={16} /><span>Canvas</span><kbd>⌘1</kbd></a>
        <a className="nav-item"><FolderKanban size={16} /><span>Projetos</span></a>
        <a className="nav-item"><UsersRound size={16} /><span>Agentes ativos</span><span className="count-badge">2</span></a>
        <a className="nav-item"><TerminalSquare size={16} /><span>Sessões</span><span className="count-badge muted">3</span></a>
        <a className="nav-item"><History size={16} /><span>Histórico</span></a>
      </nav>
      {!collapsed && (
        <div className="project-list">
          <div className="section-label"><span>PROJETOS</span><button className="icon-button" title="Adicionar projeto"><Plus size={14} /></button></div>
          {projects.length === 0 ? <p className="empty-sidebar">Nenhum projeto registrado.</p> : projects.map((project) => <button className={`project-item ${project.id === activeProject?.id ? 'selected' : ''}`} key={project.id} onClick={() => onProjectSelect(project)}><span className="project-dot" />{project.name}</button>)}
        </div>
      )}
      <div className="sidebar-bottom"><a className="nav-item"><Settings2 size={16} /><span>Configurações</span></a></div>
    </aside>
  );
}
