import { Box, ChevronDown, CircleHelp, Cloud, FolderKanban, LayoutDashboard, Monitor, Network, Plus, Search, Server, Settings2 } from 'lucide-react';
import type { Project, Workspace } from '@workflow-ide/shared-types';
import { useIdeStore } from '../stores/ide-store';
import type { RightTool } from './RightPanel';

type SidebarProps = {
  collapsed: boolean;
  onToggle: () => void;
  onProjectSelect: (project: Project) => void;
  workspaces?: Workspace[];
  activeWorkspace?: Workspace | null;
  onWorkspaceSelect?: (workspace: Workspace) => void;
  onCreateWorkspace?: () => void;
  onOpenNewProject?: () => void;
  onOpenCommandPalette?: () => void;
  onOpenTool?: (tool: RightTool) => void;
  runningAgentsCount?: number;
};

export function Sidebar({
  collapsed,
  onToggle,
  onProjectSelect,
  workspaces = [],
  activeWorkspace = null,
  onWorkspaceSelect,
  onCreateWorkspace,
  onOpenNewProject,
  onOpenCommandPalette,
  onOpenTool,
  runningAgentsCount = 0,
}: SidebarProps) {
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);

  return (
    <aside className={`sidebar ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <div className="brand-row">
        <button className="brand-mark" onClick={onToggle} aria-label="Alternar sidebar" title="Recolher / expandir sidebar">
          <Box size={15} />
        </button>
        {!collapsed && (
          <>
            <span className="brand-name">Workflow IDE</span>
            <button className="sidebar-project-menu" onClick={onOpenNewProject} aria-label="Adicionar projeto" title="Adicionar projeto">
              <Plus size={13} />
            </button>
          </>
        )}
      </div>

      {!collapsed && (
        <button className="sidebar-search" onClick={onOpenCommandPalette} title="Buscar comandos e arquivos (Ctrl+K)">
          <Search size={14} />
          <span>Buscar ou executar...</span>
          <kbd>Ctrl K</kbd>
        </button>
      )}

      <nav className="primary-nav" aria-label="Navegação principal">
        <button className="nav-item" onClick={() => onOpenTool?.('overview')}>
          <LayoutDashboard size={15} />
          <span>Início</span>
        </button>
      </nav>

      {!collapsed && (
        <div className="sidebar-scroll">
          <section className="sidebar-section">
            <div className="section-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span><ChevronDown size={11} />PROJETOS</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span className="section-count">{projects.length}</span>
                <button
                  type="button"
                  onClick={onOpenNewProject}
                  style={{ background: 'transparent', border: 0, color: '#aaa', cursor: 'pointer', padding: 0 }}
                  title="Novo projeto"
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
            {projects.slice(0, 6).map((project) => (
              <button
                className={`project-item ${project.id === activeProject?.id ? 'selected' : ''}`}
                key={project.id}
                onClick={() => onProjectSelect(project)}
                title={project.path}
              >
                <FolderKanban size={14} />
                {project.name}
              </button>
            ))}
            {projects.length === 0 && <p className="empty-sidebar">Nenhum projeto registrado.</p>}
          </section>

          <section className="sidebar-section">
            <div className="section-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span><ChevronDown size={11} />WORKSPACES</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span className="section-count">{workspaces.length}</span>
                {onCreateWorkspace && (
                  <button
                    type="button"
                    onClick={onCreateWorkspace}
                    style={{ background: 'transparent', border: 0, color: '#aaa', cursor: 'pointer', padding: 0 }}
                    title="Criar novo workspace"
                  >
                    <Plus size={12} />
                  </button>
                )}
              </div>
            </div>
            {workspaces.map((workspace) => (
              <button
                className={`workspace-item ${workspace.id === activeWorkspace?.id ? 'selected' : ''}`}
                key={workspace.id}
                onClick={() => onWorkspaceSelect?.(workspace)}
              >
                <Network size={14} />
                {workspace.name}
                <span className="item-presence" />
              </button>
            ))}
            {workspaces.length === 0 && <p className="empty-sidebar">Nenhum workspace ativo.</p>}
          </section>

          <section className="sidebar-section">
            <div className="section-label">
              <span><ChevronDown size={11} />AGENTES ATIVOS</span>
              <span className="section-count">{runningAgentsCount}</span>
            </div>
            <button className="add-agent" onClick={() => onOpenTool?.('agents')}>
              <Plus size={13} />
              {runningAgentsCount > 0 ? `${runningAgentsCount} agentes em execução` : 'Gerenciar agentes'}
            </button>
          </section>

          <section className="sidebar-section">
            <div className="section-label"><span><ChevronDown size={11} />AMBIENTES</span></div>
            <button className="environment-item" onClick={() => onOpenTool?.('terminal')}>
              <Monitor size={14} />
              Local
              <span className="env-dot online" />
            </button>
            <button className="environment-item" onClick={() => onOpenTool?.('processes')}>
              <Server size={14} />
              Processos
              <span className="env-dot online" />
            </button>
            <button className="environment-item" disabled style={{ opacity: 0.5 }}>
              <Cloud size={14} />
              VPS Ubuntu (remoto)
              <span className="env-dot" />
            </button>
          </section>
        </div>
      )}

      <div className="sidebar-bottom">
        {!collapsed && (
          <div className="user-block">
            <span className="user-avatar">YS</span>
            <span>
              <strong>Yago Santana</strong>
              <small>v0.1.0-proto</small>
            </span>
          </div>
        )}
        <button className="icon-button" title="Visão geral" onClick={() => onOpenTool?.('overview')}>
          <CircleHelp size={15} />
        </button>
        <button className="icon-button" title="Configurações e permissões" onClick={() => onOpenTool?.('agents')}>
          <Settings2 size={15} />
        </button>
      </div>
    </aside>
  );
}
