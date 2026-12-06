import { useEffect, useState } from 'react';
import { FolderPlus, ListTodo, MessageSquare, Plus, Search, Settings, SquareTerminal, type LucideIcon } from 'lucide-react';
import type { AgentSessionRecord, Project, SshConnection, Workspace } from '@cactos-ide/shared-types';
import { formatShortcut } from '../../lib/platform';
import { listSshConnections } from '../../lib/runtime';
import { loadWorkspaceOptions, saveWorkspaceOptions, type WorkspaceOptions, type WorktreeItem } from '../../lib/workspace-options';
import type { TabKind } from '../../stores/workspace-tabs-store';
import { IconButton } from '../shared/IconButton';
import { Tooltip } from '../shared/Tooltip';
import { ProjectTree } from '../projects/ProjectTree';
import { WorkspaceOptionsMenu } from '../projects/WorkspaceOptionsMenu';
import { useProjectGitInfo } from '../projects/use-project-worktrees';
import { AccountBadge } from './AccountBadge';
import { HelpMenu } from './HelpMenu';
import { CanvasIcon } from '../shared/CanvasIcon';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

export type SidebarNavKind = Extract<TabKind, 'home' | 'canvas' | 'terminal' | 'chat'>;

type SidebarProps = {
  activeKind: TabKind | null;
  tasksActive: boolean;
  projects: Project[];
  activeProject: Project | null;
  workspacesByProject: Record<string, Workspace[]>;
  activeWorkspace: Workspace | null;
  agentSessions: AgentSessionRecord[];
  onSearch: () => void;
  onOpenTasks: () => void;
  onOpenKind: (kind: SidebarNavKind) => void;
  onNewInstance: (kind: Exclude<SidebarNavKind, 'home'>) => void;
  onProjectSelect: (project: Project) => void;
  onWorkspaceSelect: (workspace: Workspace, project: Project) => void;
  onCreateWorkspace: (project: Project) => void;
  onAddProject: () => void;
  onCreateWorktree: (project: Project) => void;
  onOpenWorktreeTerminal: (project: Project, path: string) => void;
  onOpenWorktreeAsProject: (project: Project, item: WorktreeItem) => void;
  onOpenAgents: () => void;
  onOpenAgentSession: (project: Project, cwd: string, sessionId: string) => void;
  onOpenCliAgentTab: (tabId: string) => void;
  onRemoveProject?: (project: Project) => void;
  onRenameCanvas?: (workspace: Workspace, name: string) => Promise<void>;
  onDuplicateCanvas?: (workspace: Workspace, project: Project) => void;
  onDeleteCanvas?: (workspace: Workspace, project: Project) => void;
  onOpenSettings: (section?: string) => void;
  onRestart: () => void;
  /** Incrementado pelo App quando worktrees foram criados/alterados. */
  gitRefreshToken?: number;
};

type NavItem = { kind: SidebarNavKind; label: string; icon: LucideIcon | typeof CanvasIcon; creatable: boolean };
const NAV: NavItem[] = [
  { kind: 'canvas', label: 'Canvas', icon: CanvasIcon, creatable: true },
  { kind: 'terminal', label: 'Terminal', icon: SquareTerminal, creatable: true },
  { kind: 'chat', label: 'Chat', icon: MessageSquare, creatable: true },
];

export function Sidebar(props: SidebarProps) {
  const {
    activeKind, tasksActive, projects, activeProject, workspacesByProject, activeWorkspace, agentSessions,
    onSearch, onOpenTasks, onOpenKind, onNewInstance, onProjectSelect, onWorkspaceSelect, onCreateWorkspace,
    onAddProject, onCreateWorktree, onOpenWorktreeTerminal, onOpenWorktreeAsProject, onOpenAgents, onOpenAgentSession, onOpenCliAgentTab, onRemoveProject, onRenameCanvas, onDuplicateCanvas, onDeleteCanvas, onOpenSettings,
    onRestart, gitRefreshToken = 0,
  } = props;
  const [options, setOptions] = useState<WorkspaceOptions>(loadWorkspaceOptions);
  const [sshConnections, setSshConnections] = useState<SshConnection[]>([]);
  const { info, refresh } = useProjectGitInfo(projects);

  useEffect(() => saveWorkspaceOptions(options), [options]);
  useEffect(() => {
    const reload = () => setOptions(loadWorkspaceOptions());
    window.addEventListener('cactos-ide:workspace-options', reload);
    window.addEventListener('cactos-ide:workspace-options-reset', reload);
    return () => {
      window.removeEventListener('cactos-ide:workspace-options', reload);
      window.removeEventListener('cactos-ide:workspace-options-reset', reload);
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    void listSshConnections()
      .then((connections) => !cancelled && setSshConnections(connections))
      .catch(() => !cancelled && setSshConnections([]));
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (gitRefreshToken > 0) for (const project of projects) void refresh(project);
    // Recarrega somente quando o App sinaliza uma mudança de worktrees.
  }, [gitRefreshToken]);

  const copyPath = (path: string) => void navigator.clipboard?.writeText(path);
  const visibleCount = options.projectIds ? projects.filter((project) => options.projectIds!.includes(project.id)).length : projects.length;

  return (
    <div className="cx-sidebar">
      <div className="cx-sidebar-top">
        <button type="button" className="cx-search" onClick={onSearch} aria-label="Buscar ou executar">
          <Search size={14} aria-hidden />
          <span>Buscar</span>
          <kbd>{formatShortcut('Mod', 'K')}</kbd>
        </button>
        <nav className="cx-nav" aria-label="Navegação principal">
          {NAV.map(({ kind, label, icon: Icon, creatable }) => {
            const selected = !tasksActive && activeKind === kind;
            return (
              <div key={kind} className="cx-nav-row" data-active={selected || undefined}>
                <button type="button" className="cx-nav-button" aria-current={selected ? 'page' : undefined} onClick={() => onOpenKind(kind)}>
                  <Icon size={15} aria-hidden />
                  <span>{label}</span>
                </button>
                {creatable && (
                  <Tooltip label={`Novo ${label}`} side="right">
                    <button type="button" className="cx-nav-add" aria-label={`Novo ${label}`} onClick={() => onNewInstance(kind as Exclude<SidebarNavKind, 'home'>)}>
                      <Plus size={14} aria-hidden />
                    </button>
                  </Tooltip>
                )}
              </div>
            );
          })}
          <div className="cx-nav-row" data-active={tasksActive || undefined}>
            <button type="button" className="cx-nav-button" aria-current={tasksActive ? 'page' : undefined} onClick={onOpenTasks}>
              <ListTodo size={15} aria-hidden />
              <span>Tarefas</span>
            </button>
          </div>
        </nav>
        <div className="cx-sidebar-workspace">
          <span className="cx-sidebar-workspace-label">Espaço atual</span>
          <WorkspaceSwitcher />
        </div>
      </div>

      <section className="cx-projects" aria-label="Projetos">
        <header className="cx-section-head">
          <span className="cx-section-title">Projetos</span>
          <span className="cx-count" aria-label={`${visibleCount} projetos`}>{visibleCount}</span>
          <span className="cx-spacer" />
          <WorkspaceOptionsMenu options={options} onChange={setOptions} projects={projects} sshConnections={sshConnections} />
          <IconButton label="Adicionar projeto" onClick={onAddProject}>
            <FolderPlus size={15} aria-hidden />
          </IconButton>
          <IconButton
            label={activeProject ? `Novo worktree em ${activeProject.name}` : 'Novo worktree (selecione um projeto)'}
            disabled={!activeProject}
            onClick={() => activeProject && onCreateWorktree(activeProject)}
          >
            <Plus size={16} aria-hidden />
          </IconButton>
        </header>
        <div className="cx-projects-scroll">
          <ProjectTree
            projects={projects}
            activeProject={activeProject}
            workspacesByProject={workspacesByProject}
            activeWorkspace={activeWorkspace}
            gitInfo={info}
            agentSessions={agentSessions}
            sshConnections={sshConnections}
            options={options}
            onProjectSelect={onProjectSelect}
            onWorkspaceSelect={onWorkspaceSelect}
            onCreateWorkspace={onCreateWorkspace}
            onBranchChanged={(project) => { void refresh(project); }}
            onOpenWorktreeTerminal={onOpenWorktreeTerminal}
            onOpenWorktreeAsProject={onOpenWorktreeAsProject}
            onOpenAgents={onOpenAgents}
            onOpenAgentSession={onOpenAgentSession}
            onOpenCliAgentTab={onOpenCliAgentTab}
            onRemoveProject={onRemoveProject}
            onRenameCanvas={onRenameCanvas}
            onDuplicateCanvas={onDuplicateCanvas}
            onDeleteCanvas={onDeleteCanvas}
            onCopyPath={copyPath}
          />
        </div>
      </section>

      <footer className="cx-sidebar-footer">
        <div className="cx-footer-row">
          <AccountBadge />
          <IconButton label="Configurações" shortcut={formatShortcut('Mod', ',')} onClick={() => onOpenSettings()} tooltipSide="top">
            <Settings size={16} aria-hidden />
          </IconButton>
          <HelpMenu onOpenShortcuts={() => onOpenSettings('shortcuts')} onCheckUpdates={() => onOpenSettings('updates')} onRestart={onRestart} />
        </div>
      </footer>
    </div>
  );
}
