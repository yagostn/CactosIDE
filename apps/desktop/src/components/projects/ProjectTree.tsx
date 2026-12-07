import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Copy, FolderOpen, GitBranchPlus, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import type { AgentSessionRecord, Project, SshConnection, Workspace } from '@cactos-ide/shared-types';
import { agentStatusKind, filterWorktrees, groupWorktrees, sortWorktrees, type WorkspaceOptions, type WorktreeItem } from '../../lib/workspace-options';
import { projectHostId, samePath } from '../../lib/agent-meta';
import { readJson, writeJson } from '../../lib/safe-storage';
import { EmptyState } from '../shared/EmptyState';
import { IconButton } from '../shared/IconButton';
import { CanvasIcon } from '../shared/CanvasIcon';
import { Menu, MenuItem, MenuSeparator } from '../shared/Menu';
import { CanvasList } from '../canvas/CanvasSidebarItems';
import { applyManualOrder, readProjectOrder, writeProjectOrder } from '../../lib/project-order';
import { agentRows, terminalRows, worktreeActivity } from '../../lib/sidebar-activity';
import { useWorkspaceTabs } from '../../stores/workspace-tabs-store';
import { useRowReorder } from './use-row-reorder';
import { OwnerAvatar } from './OwnerAvatar';
import { ProjectCard } from './ProjectCard';
import { CreateBranchDialog } from './CreateBranchDialog';
import type { ProjectGitInfo } from './use-project-worktrees';

const AGENT_RANK = ['running', 'waiting', 'error', 'idle'] as const;
const EXPANDED_KEY = 'cactos-ide:sidebar-expanded-projects';

type ProjectTreeProps = {
  projects: Project[];
  activeProject: Project | null;
  workspacesByProject: Record<string, Workspace[]>;
  activeWorkspace: Workspace | null;
  gitInfo: Record<string, ProjectGitInfo>;
  agentSessions: AgentSessionRecord[];
  sshConnections: SshConnection[];
  options: WorkspaceOptions;
  onProjectSelect: (project: Project) => void;
  onWorkspaceSelect: (workspace: Workspace, project: Project) => void;
  onCreateWorkspace: (project: Project) => void;
  onBranchChanged: (project: Project) => void;
  onOpenWorktreeTerminal: (project: Project, path: string) => void;
  onOpenWorktreeAsProject: (project: Project, item: WorktreeItem) => void;
  onOpenAgents?: () => void;
  onOpenAgentSession: (project: Project, cwd: string, sessionId: string) => void;
  onOpenCliAgentTab: (tabId: string) => void;
  onRemoveProject?: (project: Project) => void;
  onRenameCanvas?: (workspace: Workspace, name: string) => Promise<void>;
  onDuplicateCanvas?: (workspace: Workspace, project: Project) => void;
  onDeleteCanvas?: (workspace: Workspace, project: Project) => void;
  onCopyPath: (path: string) => void;
};

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

export function orderProjects(projects: Project[], order: WorkspaceOptions['projectOrder']): Project[] {
  if (order === 'name') return [...projects].sort((a, b) => a.name.localeCompare(b.name));
  if (order === 'recent') return [...projects].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return projects;
}

export function ProjectTree(props: ProjectTreeProps) {
  const {
    projects, activeProject, workspacesByProject, activeWorkspace, gitInfo, agentSessions,
    sshConnections, options, onProjectSelect, onWorkspaceSelect, onCreateWorkspace, onBranchChanged,
    onOpenWorktreeTerminal, onOpenWorktreeAsProject, onOpenAgents, onOpenAgentSession, onOpenCliAgentTab, onRemoveProject, onRenameCanvas, onDuplicateCanvas, onDeleteCanvas, onCopyPath,
  } = props;
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(readJson<string[]>(EXPANDED_KEY, [], isStringArray)),
  );
  const [createBranchProjectId, setCreateBranchProjectId] = useState<string | null>(null);
  // No modo agrupado por projeto, mantém um único cartão e alterna qual worktree
  // ele representa quando a branch já está aberta em outro worktree.
  const [selectedWorktreeByProject, setSelectedWorktreeByProject] = useState<Record<string, string>>({});

  useEffect(() => writeJson(EXPANDED_KEY, [...expanded]), [expanded]);
  useEffect(() => {
    if (activeProject)
      setExpanded((current) => (current.has(activeProject.id) ? current : new Set([...current, activeProject.id])));
  }, [activeProject]);

  const hostName = (hostId: string) =>
    hostId === 'local' ? 'Local' : `SSH · ${sshConnections.find((connection) => connection.id === hostId)?.name ?? 'host'}`;

  const [savedOrder, setSavedOrder] = useState<string[]>(readProjectOrder);
  const tabs = useWorkspaceTabs((state) => state.tabs);
  const openChatSessions = useMemo(() => new Set(tabs.filter((tab) => tab.kind === 'chat' && tab.sessionId).map((tab) => tab.sessionId!)), [tabs]);
  // A árvore mostra o que está aberto/ativo; conversas encerradas continuam no histórico do chat.
  const visibleAgentSessions = useMemo(() => agentSessions.filter((session) =>
    openChatSessions.has(session.id) || ['running', 'waiting'].includes(agentStatusKind(session.status))), [agentSessions, openChatSessions]);
  const ordered = useMemo(
    () => (options.projectOrder === 'manual' ? applyManualOrder(projects, savedOrder) : orderProjects(projects, options.projectOrder)),
    [projects, options.projectOrder, savedOrder],
  );
  const canReorder = options.projectOrder === 'manual' && options.groupBy === 'project';
  const reorder = useRowReorder(ordered.map((project) => project.id), (next) => { setSavedOrder(next); writeProjectOrder(next); }, { threshold: 6 });

  const itemsByProject = useMemo(() => {
    const result = new Map<string, WorktreeItem[]>();
    for (const project of ordered) {
      const info = gitInfo[project.id];
      const hostId = projectHostId(project.path);
      const sessions = project.id === activeProject?.id ? visibleAgentSessions : [];
      const items: WorktreeItem[] = (info?.worktrees ?? [])
        .filter((worktree) => !worktree.bare)
        .map((worktree, index) => {
          const own = sessions.filter((session) => samePath(session.cwd, worktree.path));
          const status = AGENT_RANK.find((kind) => own.some((session) => agentStatusKind(session.status) === kind)) ?? 'none';
          const recentAt = own.reduce((max, session) => Math.max(max, Date.parse(session.startedAt) || 0), 0);
          return {
            key: `${project.id}:${worktree.path}`,
            projectId: project.id,
            path: worktree.path,
            branch: worktree.branch?.replace(/^refs\/heads\//, '') ?? null,
            primary: index === 0,
            detached: worktree.branch === null,
            hostId,
            status,
            recentAt,
          };
        });
      result.set(project.id, items);
    }
    return result;
  }, [ordered, gitInfo, visibleAgentSessions, activeProject?.id]);

  const visibleProjects = ordered.filter((project) => !options.projectIds || options.projectIds.includes(project.id));
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? 'Projeto';

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderCard = (project: Project, item: WorktreeItem, withProjectName: boolean, content?: ReactNode) => (
    <ProjectCard
      key={item.key}
      item={item}
      hostLabel={hostName(item.hostId)}
      projectName={withProjectName ? project.name : undefined}
      sessions={project.id === activeProject?.id ? visibleAgentSessions.filter((session) => samePath(session.cwd, item.path)) : []}
      layout={options.layout}
      properties={options.properties}
      active={project.id === activeProject?.id && (selectedWorktreeByProject[project.id] === item.path || (!selectedWorktreeByProject[project.id] && item.primary))}
      activity={worktreeActivity(tabs, project.id === activeProject?.id ? visibleAgentSessions : [], project.id, project.path, item.path)}
      agents={[
        ...terminalRows(tabs, project.id, project.path, item.path),
        ...(project.id === activeProject?.id ? agentRows(visibleAgentSessions.filter((session) => samePath(session.cwd, item.path))) : []),
      ]}
      onOpen={() => onProjectSelect(project)}
      onOpenTerminal={() => onOpenWorktreeTerminal(project, item.path)}
      onOpenAsProject={item.primary || options.groupBy === 'project' ? undefined : () => onOpenWorktreeAsProject(project, item)}
      onOpenAgents={onOpenAgents}
      onOpenAgentSession={(sessionId) => onOpenAgentSession(project, item.path, sessionId)}
      onOpenCliAgentTab={onOpenCliAgentTab}
      onCopyPath={() => onCopyPath(item.path)}
      onBranchChanged={() => onBranchChanged(project)}
      onOpenExistingWorktree={(path) => {
        const existing = (itemsByProject.get(project.id) ?? []).find((candidate) => candidate.path === path);
        if (existing) {
          setSelectedWorktreeByProject((current) => ({ ...current, [project.id]: existing.path }));
          onProjectSelect(project);
        }
      }}
    >{content}</ProjectCard>
  );

  if (projects.length === 0)
    return <EmptyState icon={<FolderOpen size={18} />} title="Nenhum projeto" description="Adicione uma pasta, clone um repositório ou crie um projeto." />;

  if (options.groupBy !== 'project') {
    const all = visibleProjects.flatMap((project) =>
      filterWorktrees(itemsByProject.get(project.id) ?? [], options).map((item) => ({ project, item })),
    );
    const sorted = sortWorktrees(all.map(({ item }) => item), options.sortBy);
    const groups = groupWorktrees(sorted, options.groupBy, projectName);
    if (sorted.length === 0)
      return <EmptyState title="Nenhum worktree corresponde aos filtros" description="Ajuste os filtros em Opções do espaço de trabalho." />;
    return (
      <div className="cx-tree" role="tree" aria-label="Worktrees">
        {groups.map((group) => (
          <div key={group.key} className="cx-group">
            {group.label && <div className="cx-group-label">{group.label}<span>{group.items.length}</span></div>}
            {group.items.map((item) => {
              const project = projects.find((candidate) => candidate.id === item.projectId)!;
              return renderCard(project, item, true);
            })}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="cx-tree" role="tree" aria-label="Projetos">
      {visibleProjects.map((project) => {
        const info = gitInfo[project.id];
        const isOpen = expanded.has(project.id);
        const items = sortWorktrees(filterWorktrees(itemsByProject.get(project.id) ?? [], options), options.sortBy);
        const [mainItem] = items;
        const selectedPath = selectedWorktreeByProject[project.id];
        const selectedItem = selectedPath
          ? (itemsByProject.get(project.id) ?? []).find((item) => item.path === selectedPath)
          : undefined;
        const displayedItem = selectedItem ?? mainItem;
        const total = itemsByProject.get(project.id)?.length ?? 0;
        const canvases = workspacesByProject[project.id] ?? [];
        const canvasContent = canvases.length > 0 ? (
          <CanvasList
            workspaces={canvases}
            activeId={project.id === activeProject?.id ? (activeWorkspace?.id ?? null) : null}
            onCreate={() => onCreateWorkspace(project)}
            onOpen={(workspace) => onWorkspaceSelect(workspace, project)}
            onRename={(workspace, name) => onRenameCanvas?.(workspace, name) ?? Promise.resolve()}
            onDuplicate={(workspace) => onDuplicateCanvas?.(workspace, project)}
            onDelete={(workspace) => onDeleteCanvas?.(workspace, project)}
          />
        ) : (
          <button type="button" className="cx-inline-action" onClick={() => onCreateWorkspace(project)}>
            <Plus size={12} aria-hidden /> Criar canvas
          </button>
        );
        return (
          <div
            key={project.id}
            ref={reorder.register(project.id)}
            className="cx-project"
            data-active={project.id === activeProject?.id || undefined}
            data-dragging={reorder.dragging === project.id || undefined}
            data-drop={reorder.drop?.id === project.id ? reorder.drop.placement : undefined}
          >
            <div className="cx-project-row">
              <button
                type="button"
                className={`cx-project-name${canReorder && visibleProjects.length > 1 ? ' cx-project-name-draggable' : ''}`}
                title={project.path}
                aria-label={`${isOpen ? 'Recolher' : 'Expandir'} ${project.name}${canReorder && visibleProjects.length > 1 ? '; arraste para mover' : ''}`}
                aria-description={canReorder && visibleProjects.length > 1 ? 'Arraste para reordenar os projetos; use as setas para mover.' : undefined}
                aria-expanded={isOpen}
                onClick={() => { if (!reorder.consumeClick()) toggle(project.id); }}
                {...(canReorder && visibleProjects.length > 1 ? reorder.handleProps(project.id) : {})}
              >
                {options.properties.includes('avatar') ? (
                  <OwnerAvatar owner={info?.remote?.owner ?? null} fallbackLabel={project.name} />
                ) : null}
                <span className="cx-truncate">{project.name}</span>
                {info?.remote && <span className="cx-muted cx-truncate">{info.remote.owner}/{info.remote.repo}</span>}
              </button>
              <Menu
                label={`Ações de ${project.name}`}
                align="end"
                width={210}
                trigger={({ open, toggle: toggleMenu, ref, menuId }) => (
                  <IconButton ref={ref} label={`Ações de ${project.name}`} size="sm" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggleMenu}>
                    <MoreHorizontal size={14} aria-hidden />
                  </IconButton>
                )}
              >
                {(close) => (
                  <>
                    <MenuItem icon={<FolderOpen size={14} />} onSelect={() => { close(); onProjectSelect(project); }}>Abrir projeto</MenuItem>
                    <MenuItem icon={<GitBranchPlus size={14} />} onSelect={() => { close(); setCreateBranchProjectId(project.id); }}>Criar branch</MenuItem>
                    <MenuItem icon={<CanvasIcon size={14} />} onSelect={() => { close(); onCreateWorkspace(project); }}>Novo canvas</MenuItem>
                    <MenuItem icon={<Copy size={14} />} onSelect={() => { close(); onCopyPath(project.path); }}>Copiar caminho</MenuItem>
                    {onRemoveProject && <>
                      <MenuSeparator />
                      <MenuItem icon={<Trash2 size={14} />} onSelect={() => { close(); onRemoveProject(project); }}>Remover projeto da IDE</MenuItem>
                    </>}
                  </>
                )}
              </Menu>
            </div>
            <CreateBranchDialog
              open={createBranchProjectId === project.id}
              onOpenChange={(open) => setCreateBranchProjectId(open ? project.id : null)}
              projectPath={project.path}
              onCreated={() => onBranchChanged(project)}
            />
            {isOpen && (
              <div className="cx-project-children" role="group">
                {info?.loading && total === 0 && <div className="cx-muted cx-pad">Carregando worktrees…</div>}
                {!info?.loading && info?.error && (
                  <div className="cx-muted cx-pad" title={info.error}>Git indisponível neste projeto</div>
                )}
                {displayedItem && renderCard(project, displayedItem, false, canvasContent)}
                {total > 0 && items.length === 0 && (
                  <div className="cx-muted cx-pad">{total} worktree{total === 1 ? '' : 's'} oculto{total === 1 ? '' : 's'} pelos filtros</div>
                )}
                {!displayedItem && canvasContent}
              </div>
            )}
          </div>
        );
      })}
      {visibleProjects.length === 0 && (
        <EmptyState title="Nenhum projeto corresponde aos filtros" description="Ajuste os filtros em Opções do espaço de trabalho." />
      )}
    </div>
  );
}
