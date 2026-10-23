import { Box, ChevronDown, CircleHelp, Cloud, FolderKanban, LayoutDashboard, Monitor, Network, Plus, Search, Server, Settings2 } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';
import { useIdeStore } from '../stores/ide-store';

type SidebarProps = { collapsed: boolean; onToggle: () => void; onProjectSelect: (project: Project) => void };

export function Sidebar({ collapsed, onToggle, onProjectSelect }: SidebarProps) {
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);

  return <aside className={`sidebar ${collapsed ? 'sidebar-collapsed' : ''}`}>
    <div className="brand-row">
      <button className="brand-mark" onClick={onToggle} aria-label="Alternar sidebar"><Box size={15} /></button>
      {!collapsed && <><span className="brand-name">Workflow IDE</span><button className="sidebar-project-menu" aria-label="Menu do projeto"><ChevronDown size={13} /></button></>}
    </div>
    {!collapsed && <button className="sidebar-search"><Search size={14} /><span>Buscar ou executar...</span><kbd>Ctrl K</kbd></button>}
    <nav className="primary-nav" aria-label="Navegação principal"><button className="nav-item"><LayoutDashboard size={15} /><span>Início</span></button></nav>
    {!collapsed && <div className="sidebar-scroll">
      <section className="sidebar-section">
        <div className="section-label"><span><ChevronDown size={11} />PROJETOS</span><span className="section-count">{projects.length}</span></div>
        {projects.slice(0, 4).map((project) => <button className={`project-item ${project.id === activeProject?.id ? 'selected' : ''}`} key={project.id} onClick={() => onProjectSelect(project)}><FolderKanban size={14} />{project.name}</button>)}
        {projects.length === 0 && <p className="empty-sidebar">Nenhum projeto registrado.</p>}
      </section>
      <section className="sidebar-section">
        <div className="section-label"><span><ChevronDown size={11} />WORKSPACES</span><span className="section-count">3</span></div>
        <button className="workspace-item selected"><Network size={14} />Desenvolvimento de API<span className="item-presence" /></button>
        <button className="workspace-item"><Network size={14} />Frontend Dashboard<span className="item-presence" /></button>
        <button className="workspace-item"><Network size={14} />Revisão de Código<span className="item-presence" /></button>
      </section>
      <section className="sidebar-section">
        <div className="section-label"><span><ChevronDown size={11} />AGENTES ATIVOS</span><span className="section-count">0</span></div>
        <button className="add-agent"><Plus size={13} />Adicionar agente</button>
      </section>
      <section className="sidebar-section">
        <div className="section-label"><span><ChevronDown size={11} />AMBIENTES</span></div>
        <button className="environment-item"><Monitor size={14} />Local<span className="env-dot online" /></button>
        <button className="environment-item"><Cloud size={14} />VPS Ubuntu<span className="env-dot" /></button>
        <button className="environment-item"><Server size={14} />Servidor de desenvolvimento<span className="env-dot online" /></button>
      </section>
    </div>}
    <div className="sidebar-bottom">
      {!collapsed && <div className="user-block"><span className="user-avatar">YS</span><span><strong>Yago Santana</strong><small>v0.1.0-proto</small></span></div>}
      <button className="icon-button" title="Ajuda"><CircleHelp size={15} /></button><button className="icon-button" title="Configurações"><Settings2 size={15} /></button>
    </div>
  </aside>;
}
