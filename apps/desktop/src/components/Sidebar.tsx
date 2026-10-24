import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  FolderKanban,
  FolderOpen,
  House,
  ListTodo,
  Monitor,
  PanelLeft,
  Plus,
  Search,
  Server,
  Settings,
  SquareTerminal,
  Terminal,
} from 'lucide-react';
import type { AgentSessionRecord, Project, Workspace } from '@cactos-ide/shared-types';

type SidebarProps = {
  collapsed: boolean;
  onToggle: () => void;
  viewMode: 'home' | 'canvas' | 'console' | 'chat';
  onGoHome: () => void;
  onOpenTasks: () => void;
  projects: Project[];
  activeProject: Project | null;
  onProjectSelect: (project: Project) => void;
  workspacesByProject: Record<string, Workspace[]>;
  activeWorkspace: Workspace | null;
  onWorkspaceSelect: (workspace: Workspace, project: Project) => void;
  onCreateWorkspace: (project?: Project) => void;
  onOpenNewProject: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings?: () => void;
  agentSessions: AgentSessionRecord[];
  terminalCount: number;
  onOpenAgents: () => void;
  onOpenTerminal: () => void;
};

type EnvironmentId = 'local' | 'vps' | 'development';

const ENVIRONMENTS: Array<{ id: EnvironmentId; name: string; detail: string; status: 'online' | 'offline'; icon: typeof Monitor }> = [
  { id: 'local', name: 'Local Mac', detail: 'Nesta máquina', status: 'online', icon: Monitor },
  { id: 'vps', name: 'VPS Ubuntu', detail: 'Conexão salva', status: 'offline', icon: Cloud },
  { id: 'development', name: 'Servidor de desenvolvimento', detail: 'Conexão salva', status: 'online', icon: Server },
];

const AGENT_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  anthropic: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  google: 'Gemini CLI',
};

function agentLabel(agentId: string): string {
  return AGENT_NAMES[agentId.toLowerCase()] ?? agentId;
}

function agentStatusLabel(status: string): string {
  return { running: 'Executando', waiting: 'Aguardando', idle: 'Ocioso', exited: 'Encerrado', cancelled: 'Encerrado', error: 'Erro' }[status] ?? status;
}

function agentStatusClass(status: string): string {
  if (status === 'running') return 'is-running';
  if (status === 'waiting' || status === 'awaiting') return 'is-waiting';
  if (status === 'error' || status === 'failed') return 'is-error';
  return 'is-idle';
}

export function Sidebar({
  collapsed,
  onToggle,
  viewMode,
  onGoHome,
  onOpenTasks,
  projects,
  activeProject,
  onProjectSelect,
  workspacesByProject,
  activeWorkspace,
  onWorkspaceSelect,
  onCreateWorkspace,
  onOpenNewProject,
  onOpenCommandPalette,
  onOpenSettings,
  agentSessions,
  terminalCount,
  onOpenAgents,
  onOpenTerminal,
}: SidebarProps) {
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('cactos-ide:sidebar-expanded-projects') ?? '[]');
      return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []);
    } catch {
      return new Set();
    }
  });
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<Set<string>>(() => new Set());
  const [environmentOpen, setEnvironmentOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [environmentId, setEnvironmentId] = useState<EnvironmentId>(() => {
    const saved = localStorage.getItem('cactos-ide:environment') as EnvironmentId | null;
    return saved && ENVIRONMENTS.some((environment) => environment.id === saved) ? saved : 'local';
  });
  const [projectMenu, setProjectMenu] = useState<{ project: Project; x: number; y: number } | null>(null);
  const environmentRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const activeEnvironment = ENVIRONMENTS.find((environment) => environment.id === environmentId) ?? ENVIRONMENTS[0];
  const commandShortcut = navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K';

  useEffect(() => {
    localStorage.setItem('cactos-ide:sidebar-expanded-projects', JSON.stringify([...expandedProjects]));
  }, [expandedProjects]);

  useEffect(() => {
    localStorage.setItem('cactos-ide:environment', environmentId);
  }, [environmentId]);

  useEffect(() => {
    if (activeProject) setExpandedProjects((current) => current.has(activeProject.id) ? current : new Set([...current, activeProject.id]));
  }, [activeProject]);

  useEffect(() => {
    if (activeWorkspace) setExpandedWorkspaces((current) => current.has(activeWorkspace.id) ? current : new Set([...current, activeWorkspace.id]));
  }, [activeWorkspace]);

  useEffect(() => {
    const closeMenus = (event: MouseEvent) => {
      if (!environmentRef.current?.contains(event.target as Node)) setEnvironmentOpen(false);
      if (!profileRef.current?.contains(event.target as Node)) setProfileOpen(false);
      if (!(event.target as HTMLElement).closest('.cactos-project-context-menu')) setProjectMenu(null);
    };
    const closeWithEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setProjectMenu(null); };
    document.addEventListener('mousedown', closeMenus);
    document.addEventListener('keydown', closeWithEscape);
    return () => {
      document.removeEventListener('mousedown', closeMenus);
      document.removeEventListener('keydown', closeWithEscape);
    };
  }, []);

  const toggleProject = (projectId: string) => {
    setExpandedProjects((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId); else next.add(projectId);
      return next;
    });
  };

  const toggleWorkspace = (workspaceId: string) => {
    setExpandedWorkspaces((current) => {
      const next = new Set(current);
      if (next.has(workspaceId)) next.delete(workspaceId); else next.add(workspaceId);
      return next;
    });
  };

  const openProject = (project: Project) => {
    onProjectSelect(project);
    setProjectMenu(null);
  };

  if (collapsed) {
    return (
      <aside className="cactos-sidebar cactos-sidebar-collapsed chrome-glass relative flex h-full shrink-0 flex-col items-center border-r border-border py-2">
        <button onClick={onToggle} className="cactos-sidebar-collapse-button flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-hover hover:text-foreground" title="Expandir sidebar" aria-label="Expandir sidebar"><PanelLeft className="size-4" /></button>
        <div className="my-2 h-px w-6 bg-border" />
        <button onClick={onGoHome} className={`flex size-9 items-center justify-center rounded-lg ${viewMode === 'home' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-hover hover:text-foreground'}`} title="Início"><House className="size-4" /></button>
        <button onClick={onOpenCommandPalette} className="flex size-9 items-center justify-center rounded-lg text-faint hover:bg-hover hover:text-foreground" title="Buscar (Ctrl+K)"><Search className="size-4" /></button>
        <button onClick={onOpenTasks} className="flex size-9 items-center justify-center rounded-lg text-faint hover:bg-hover hover:text-foreground" title="Tarefas"><ListTodo className="size-4" /></button>
        <button onClick={onOpenNewProject} className="flex size-9 items-center justify-center rounded-lg text-faint hover:bg-hover hover:text-foreground" title="Novo projeto"><Plus className="size-4" /></button>
        <div className="mt-auto flex flex-col items-center gap-2"><div className="flex size-7 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary/60 text-[10px] font-semibold text-primary-foreground">YS</div></div>
      </aside>
    );
  }

  return (
    <aside className="cactos-sidebar cactos-sidebar-expanded chrome-glass relative flex h-full shrink-0 flex-col border-r border-border select-none">
      <div className="cactos-sidebar-top px-3 pt-3">
        <button onClick={onOpenCommandPalette} className="cactos-sidebar-search flex w-full items-center gap-2 rounded-lg border bg-background/70 px-2.5 text-faint"><Search className="size-3.5" /><span className="flex-1 text-left">Buscar ou executar…</span><kbd className="rounded border px-1 font-mono text-[9.5px]">{commandShortcut}</kbd></button>
        <div className="cactos-sidebar-quick-actions">
          <button onClick={onGoHome} className={viewMode === 'home' ? 'is-active' : ''}><House className="size-3.5" />Início</button>
          <button onClick={onOpenTasks}><ListTodo className="size-3.5" />Tarefas</button>
        </div>
      </div>

      <div className="cactos-sidebar-projects">
        <div className="cactos-sidebar-section-head"><span>Projetos</span><span className="cactos-sidebar-count">{projects.length}</span><button onClick={onOpenNewProject} title="Adicionar projeto" aria-label="Adicionar projeto"><Plus className="size-3.5" /></button></div>
        <div className="cactos-project-list">
          {projects.map((project) => {
            const isProjectActive = project.id === activeProject?.id;
            const isExpanded = expandedProjects.has(project.id);
            const projectWorkspaces = workspacesByProject[project.id] ?? [];
            return (
              <div key={project.id} className={`cactos-project-tree ${isProjectActive ? 'is-active' : ''}`}>
                <div className="cactos-project-row" onContextMenu={(event) => { event.preventDefault(); setProjectMenu({ project, x: event.clientX, y: event.clientY }); }}>
                  <button onClick={() => toggleProject(project.id)} className="cactos-tree-toggle" aria-label={isExpanded ? `Recolher ${project.name}` : `Expandir ${project.name}`} aria-expanded={isExpanded}>{isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</button>
                  <button onClick={() => openProject(project)} className="cactos-project-button" title={project.path}><FolderKanban className="size-4" /><span>{project.name}</span></button>
                  <button onClick={(event) => { const bounds = event.currentTarget.getBoundingClientRect(); setProjectMenu({ project, x: Math.max(8, bounds.right - 180), y: bounds.bottom + 4 }); }} className="cactos-project-more" aria-label={`Ações de ${project.name}`} title="Mais ações">···</button>
                </div>

                {isExpanded && <div className="cactos-project-children">
                  {projectWorkspaces.length === 0 ? <div className="cactos-project-empty"><span>Sem workspace</span><button onClick={() => onCreateWorkspace(project)}><Plus className="size-3" /> Criar</button></div> : projectWorkspaces.map((workspace) => {
                    const isWorkspaceActive = workspace.id === activeWorkspace?.id;
                    const isWorkspaceExpanded = expandedWorkspaces.has(workspace.id);
                    return (
                      <div key={workspace.id} className={`cactos-workspace-tree ${isWorkspaceActive ? 'is-active' : ''}`}>
                        <div className="cactos-workspace-row">
                          <button onClick={() => toggleWorkspace(workspace.id)} className="cactos-tree-toggle" aria-label={isWorkspaceExpanded ? `Recolher ${workspace.name}` : `Expandir ${workspace.name}`} aria-expanded={isWorkspaceExpanded}>{isWorkspaceExpanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}</button>
                          <button onClick={() => { onWorkspaceSelect(workspace, project); setExpandedWorkspaces((current) => new Set([...current, workspace.id])); }} className="cactos-workspace-button" title={`Abrir ${workspace.name}`} aria-label={`Abrir ${workspace.name}`}><span className="cactos-status-dot is-online" /><span className="cactos-workspace-name">{workspace.name}</span></button>
                        </div>
                        {isWorkspaceExpanded && <div className="cactos-workspace-children">
                          {isWorkspaceActive && agentSessions.map((session) => <button key={session.id} onClick={onOpenAgents} className="cactos-session-row" title={`${agentLabel(session.agentId)} · ${agentStatusLabel(session.status)}`}><span className={`cactos-status-dot ${agentStatusClass(session.status)}`} /><span>{agentLabel(session.agentId)}</span><small>{agentStatusLabel(session.status)}</small></button>)}
                          {isWorkspaceActive && agentSessions.length === 0 && <button onClick={onOpenAgents} className="cactos-workspace-action"><Bot className="size-3" /> Iniciar agente</button>}
                          {isWorkspaceActive && terminalCount > 0 && <button onClick={onOpenTerminal} className="cactos-session-row" title="Abrir terminais deste workspace"><SquareTerminal className="size-3" /><span>Terminal{terminalCount > 1 ? `s · ${terminalCount}` : ' 1'}</span><small>ativo</small></button>}
                          {isWorkspaceActive && terminalCount === 0 && <button onClick={onOpenTerminal} className="cactos-workspace-action"><Terminal className="size-3" /> Abrir terminal</button>}
                        </div>}
                      </div>
                    );
                  })}
                </div>}
              </div>
            );
          })}
          {projects.length === 0 && <div className="cactos-sidebar-empty">Nenhum projeto registrado</div>}
        </div>
      </div>

      <div className="cactos-sidebar-bottom">
        <div ref={environmentRef} className="cactos-environment-picker">
          <button onClick={() => setEnvironmentOpen((current) => !current)} className="cactos-environment-button" aria-expanded={environmentOpen}><activeEnvironment.icon className="size-3.5" /><span className="cactos-status-dot is-online" /><span className="cactos-environment-copy"><strong>{activeEnvironment.name}</strong><small>Ambiente atual</small></span><ChevronDown className={`size-3.5 transition-transform ${environmentOpen ? 'rotate-180' : ''}`} /></button>
          {environmentOpen && <div className="cactos-environment-menu"><span className="cactos-popover-label">Ambiente atual</span>{ENVIRONMENTS.map((environment) => <button key={environment.id} onClick={() => { setEnvironmentId(environment.id); setEnvironmentOpen(false); }} className={environment.id === environmentId ? 'is-selected' : ''}><environment.icon className="size-3.5" /><span className={`cactos-status-dot ${environment.status === 'online' ? 'is-online' : 'is-offline'}`} /><span><strong>{environment.name}</strong><small>{environment.detail}</small></span></button>)}<div className="cactos-popover-divider" /><button className="cactos-environment-disabled" title="Conexões SSH ainda são gerenciadas pelo runtime existente"><Plus className="size-3.5" /> Conectar via SSH</button><button className="cactos-environment-disabled"><Settings className="size-3.5" /> Gerenciar ambientes</button></div>}
        </div>

        <div ref={profileRef} className="cactos-profile-wrap">
          {profileOpen && <div className="cactos-profile-menu"><span className="cactos-popover-label">Conta local</span><button onClick={() => { setProfileOpen(false); onOpenSettings?.(); }}><Settings className="size-3.5" /> Preferências</button></div>}
          <div className="cactos-sidebar-user"><button onClick={() => setProfileOpen((current) => !current)} className="cactos-profile-button" aria-expanded={profileOpen}><span className="cactos-profile-avatar">YS<span /></span><span className="cactos-profile-name">Yago Santana</span></button><button onClick={onOpenSettings} className="cactos-profile-settings" title="Configurações" aria-label="Configurações"><Settings className="size-3.5" /></button></div>
        </div>
      </div>

      {projectMenu && <div className="cactos-project-context-menu" style={projectMenu.x || projectMenu.y ? { left: projectMenu.x, top: projectMenu.y } : undefined}><button onClick={() => openProject(projectMenu.project)}><FolderOpen className="size-3.5" /> Abrir projeto</button><button onClick={() => { onCreateWorkspace(projectMenu.project); setProjectMenu(null); }}><Plus className="size-3.5" /> Novo workspace</button><button onClick={() => { void navigator.clipboard?.writeText(projectMenu.project.path); setProjectMenu(null); }}><Copy className="size-3.5" /> Copiar caminho</button></div>}
    </aside>
  );
}
