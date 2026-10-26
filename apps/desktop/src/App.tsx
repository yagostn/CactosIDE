import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { relaunch } from '@tauri-apps/plugin-process';
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  Panel,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type OnNodeDrag,
} from '@xyflow/react';
import {
  Activity,
  Bug,
  FolderTree,
  GitBranch,
  LayoutGrid,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  SquareTerminal,
  ListTodo,
  Users,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import {
  externalTaskSchema,
  type AgentSessionRecord,
  type PanelKind,
  type Project,
  type Workspace,
} from '@cactos-ide/shared-types';
import { CanvasNode } from './components/CanvasNode';
import { CanvasInitialFit, CanvasToolbar } from './components/canvas/CanvasToolbar';
import { ChatWorkspace } from './components/ChatWorkspace';
import { applySavedAppearance } from './components/settings/preferences';
import { EditorPane } from './components/EditorPane';
import { HomeView, type TemplatePreset } from './components/HomeView';
import { EmptyWorkspaceHome, type HomeAction } from './startup/home/EmptyWorkspaceHome';
import { VSCODE_IMPORT_LABEL, usePendingSetup } from './startup/home/use-pending-setup';
import { StartupSplash } from './startup/StartupSplash';
import { useStartupStore } from './startup/startup-store';
import { bootMark } from './startup/boot-log';
import { AppShell } from './components/layout/AppShell';
import { CenterWorkspace } from './components/layout/CenterWorkspace';
import { Sidebar, type SidebarNavKind } from './components/layout/Sidebar';
import { WorkspaceTabBar } from './components/layout/WorkspaceTabBar';
import { AddProjectDialog } from './components/projects/AddProjectDialog';
import { CreateWorktreeDialog, type WorktreeCreated } from './components/projects/CreateWorktreeDialog';
import { RightPanelShell } from './components/right-panel/RightPanelShell';
import { RightPanelTabs } from './components/right-panel/RightPanelTabs';
import type { PathChange } from './components/right-panel/FileExplorer';
import { StatusBar } from './components/status-bar/StatusBar';
import { GlobalTerminalLauncher } from './components/global-terminal/GlobalTerminalLauncher';
import { GlobalTerminalWindow } from './components/global-terminal/GlobalTerminalWindow';
import { AgentsPanel } from './components/AgentsPanel';
import { BrowserPane } from './components/BrowserPane';
import { DebugPanel } from './components/DebugPanel';
import { LogsPane } from './components/LogsPane';
import { NotesPane } from './components/NotesPane';
import { useRestoreTerminals } from './components/terminal/use-restore-terminals';
import { TaskHubPane } from './components/TaskHubPane';
import { WorkflowPanel } from './components/WorkflowPanel';
import type { SettingsCategoryId } from './components/settings/catalog';
import { ConfirmDialog } from './components/shared/ConfirmDialog';
import { SettingsLoadBoundary } from './components/settings/SettingsLoadBoundary';
import { IconButton } from './components/shared/IconButton';
import { Modal } from './components/shared/Modal';
import { TerminalTab } from './components/terminal/TerminalTab';
import { UpdateDialog } from './components/UpdateDialog';
import {
  addExistingProject,
  selectDirectory,
  createWorkspace,
  deleteWorkspaceConnection,
  deleteWorkspacePanel,
  initializeRuntime,
  listProjects,
  listWorkspaces,
  loadWorkspaceConnections,
  loadWorkspacePanels,
  saveWorkspaceConnection,
  saveWorkspacePanel,
  touchProject,
  isTauriRuntime,
  listAgentSessions,
  listSshConnections,
  loadEditorState,
  saveEditorState,
  getUpdateSafety,
  type UpdateSafety,
  parseAgentEvent,
  startProcess,
  runtimeErrorMessage,
  terminateTerminal,
} from './lib/runtime';
import {
  checkForUpdatesWithRetry,
  dismissUpdate,
  installAvailableUpdate,
  readUpdatePreferences,
  relaunchInstalledUpdate,
  type UpdateCheck,
  type UpdateProgress,
} from './lib/updater';
import { basename } from './lib/agent-meta';
import { readTerminalPreferences } from './lib/terminal-theme';
import { resolveShortcut } from './lib/shortcuts';
import type { WorktreeItem } from './lib/workspace-options';
import { useIdeStore } from './stores/ide-store';
import { useLayoutStore } from './stores/layout-store';
import { useGlobalTerminal } from './stores/global-terminal-store';
import { useRightPanelStore, type RightTab } from './stores/right-panel-store';
import { selectProjectTabs, useWorkspaceTabs, type ToolKind, type WorkspaceTab } from './stores/workspace-tabs-store';
import { readStoredPreferences } from './lib/preferences-storage';
import { EXTERNAL_TASK_DRAG_TYPE, parseExternalTaskDrag } from './lib/taskhub-dnd';

const createSettingsPage = () =>
  lazy(() => import('./components/settings/SettingsPage').then((module) => ({ default: module.SettingsPage })));

type CanvasPreferences = { snapToGrid: boolean; minimap: boolean };
type ChatLaunchIntent = { provider: 'codex' | 'claude' | 'gemini'; prompt: string };
type ConfirmRequest = {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
};

const TOOL_TITLES: Record<ToolKind, string> = {
  tasks: 'Tarefas',
  agents: 'Agentes',
  workflows: 'Workflows',
  debug: 'Depuração',
  browser: 'Navegador',
  notes: 'Notas',
  logs: 'Logs dos agentes',
};

function getCanvasPreferences(): CanvasPreferences {
  try {
    const preferences = JSON.parse(readStoredPreferences() ?? '{}') as Partial<CanvasPreferences>;
    return { snapToGrid: preferences.snapToGrid ?? true, minimap: preferences.minimap ?? true };
  } catch {
    return { snapToGrid: true, minimap: true };
  }
}

type CanvasTemplateKind = PanelKind | 'project';

const TEMPLATE_KINDS: Record<TemplatePreset, CanvasTemplateKind[]> = {
  empty: [],
  fullstack: ['project', 'agent', 'terminal', 'git'],
  review: ['project', 'agent', 'git'],
  bugfix: ['project', 'agent', 'terminal'],
  tests: ['project', 'agent', 'terminal'],
  deploy: ['project', 'terminal', 'git'],
  multiagent: ['project', 'agent', 'terminal'],
  workspace_complete: ['project', 'agent', 'terminal', 'git', 'browser', 'tasks', 'note'],
};

function templateNodes(template: TemplatePreset, project: Project | null): Node[] {
  const titles: Record<CanvasTemplateKind, string> = {
    project: project?.name ?? 'Projeto não selecionado',
    agent: 'Agente não configurado',
    terminal: 'Terminal',
    editor: 'Editor',
    note: 'Nota',
    git: 'Git',
    browser: 'Navegador',
    tasks: 'Tarefas',
    'external-task': 'Tarefa externa',
  };
  return TEMPLATE_KINDS[template].map((kind, index) => ({
    id: `template-${crypto.randomUUID()}-${index}`,
    type: 'canvas',
    position: { x: (index % 3) * 460, y: Math.floor(index / 3) * 320 },
    style: { width: kind === 'terminal' ? 520 : 380, height: kind === 'terminal' ? 320 : 280 },
    data: {
      kind,
      title: titles[kind],
      ...(kind === 'project' && project ? { path: project.path } : {}),
      ...(kind === 'agent' ? { status: 'not-configured' } : {}),
    },
  }));
}

const SETTINGS_SHORTCUT_CATEGORIES: Record<string, SettingsCategoryId> = {
  integrations: 'integrations',
  privacy: 'privacy',
  shortcuts: 'shortcuts',
  updates: 'updates',
  remote: 'remote',
  agents: 'agents',
};

export function App() {
  const [view, setView] = useState<'workspace' | 'settings'>('workspace');
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategoryId>('general');
  const [SettingsPageView, setSettingsPageView] = useState(createSettingsPage);
  const [settingsLoadAttempt, setSettingsLoadAttempt] = useState(0);
  const [nodes, setNodes, onNodesChangeState] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChangeState] = useEdgesState<Edge>([]);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [addProjectMode, setAddProjectMode] = useState<'menu' | 'clone' | 'create' | 'remote-folder' | null>(null);
  const [booted, setBooted] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [homeBusy, setHomeBusy] = useState<HomeAction | null>(null);
  const pendingSetup = usePendingSetup();
  const [worktreeDialog, setWorktreeDialog] = useState<{ projectId: string | null } | null>(null);
  const [gitRefreshToken, setGitRefreshToken] = useState(0);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [chatIntents, setChatIntents] = useState<Record<string, ChatLaunchIntent>>({});
  const [lastFile, setLastFile] = useState<string | null>(null);
  const [editorReveal, setEditorReveal] = useState<Record<string, number>>({});
  const [diffOriginal, setDiffOriginal] = useState<string | null>(null);
  const [editorStateHydrated, setEditorStateHydrated] = useState(false);
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [runCommand, setRunCommand] = useState('pnpm dev');
  const [runError, setRunError] = useState('');
  const [canvasPreferences, setCanvasPreferences] =
    useState<CanvasPreferences>(getCanvasPreferences);
  const [agentSessions, setAgentSessions] = useState<AgentSessionRecord[]>([]);
  const [workspaceOptions, setWorkspaceOptions] = useState<Workspace[]>([]);
  const [workspacesByProject, setWorkspacesByProject] = useState<Record<string, Workspace[]>>({});
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheck | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const [updateSafety, setUpdateSafety] = useState<UpdateSafety | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const setProjects = useIdeStore((state) => state.setProjects);
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);
  const setActiveProject = useIdeStore((state) => state.setActiveProject);
  const activeWorkspace = useIdeStore((state) => state.activeWorkspace);
  const setActiveWorkspace = useIdeStore((state) => state.setActiveWorkspace);
  const { setRightOpen, toggleSidebar, toggleRight } = useLayoutStore();
  const rightTab = useRightPanelStore((state) => (activeWorkspace?.id ? state.activeByWorkspace[activeWorkspace.id] : undefined) ?? state.fallback);
  const toggleGlobalTerminal = useGlobalTerminal((state) => state.toggle);

  const tabs = useWorkspaceTabs((state) => state.tabs);
  const activeTabId = useWorkspaceTabs((state) => state.activeTabId);
  const activeByProject = useWorkspaceTabs((state) => state.activeByProject);
  const projectId = activeProject?.id ?? null;
  const scopedTabs = useMemo(() => selectProjectTabs(tabs, projectId), [tabs, projectId]);
  const currentTab = useMemo<WorkspaceTab | null>(
    () =>
      scopedTabs.find((tab) => tab.id === activeTabId) ??
      scopedTabs.find((tab) => tab.id === (projectId ? activeByProject[projectId] : undefined)) ??
      scopedTabs[0] ??
      null,
    [scopedTabs, activeTabId, activeByProject, projectId],
  );
  const dirtyFileCount = tabs.filter((tab) => tab.kind === 'file' && tab.dirty).length;
  const liveTerminalCount = tabs.filter((tab) => tab.kind === 'terminal' && tab.live).length;
  const terminalCount = scopedTabs.filter((tab) => tab.kind === 'terminal').length;
  const activeFile = currentTab?.kind === 'file' ? (currentTab.path ?? null) : lastFile;
  const filePaths = useMemo(
    () =>
      scopedTabs
        .filter((tab) => tab.kind === 'file' && tab.path)
        .map((tab) => tab.path as string),
    [scopedTabs],
  );

  useEffect(() => {
    if (currentTab?.kind === 'file' && currentTab.path) setLastFile(currentTab.path);
  }, [currentTab?.kind, currentTab?.path]);

  const closeUpdateDialog = useCallback(() => {
    if (availableUpdate?.version) dismissUpdate(availableUpdate.version);
    setAvailableUpdate(null);
    setUpdateProgress(null);
    setUpdateSafety(null);
    setUpdateError(null);
  }, [availableUpdate?.version]);

  const inspectUpdateSafety = useCallback(async () => {
    const safety = await getUpdateSafety().catch((error: unknown) => ({
      safe: false,
      runningTerminals: 0,
      runningProcesses: 0,
      runningAgents: 0,
      runningWorkflows: 0,
      activeSshSessions: 0,
      reasons: [
        error instanceof Error
          ? error.message
          : 'Não foi possível verificar o trabalho em andamento.',
      ],
    }));
    setUpdateSafety(safety);
    return dirtyFileCount === 0 && safety.safe;
  }, [dirtyFileCount]);

  const installUpdate = useCallback(async () => {
    if (!availableUpdate) return;
    if (updateProgress?.phase === 'ready') {
      if (!(await inspectUpdateSafety())) return;
      try {
        await relaunchInstalledUpdate();
      } catch (error) {
        setUpdateError(
          error instanceof Error ? error.message : 'Não foi possível reiniciar após a atualização.',
        );
      }
      return;
    }
    setUpdateError(null);
    if (!(await inspectUpdateSafety())) return;
    try {
      await installAvailableUpdate(setUpdateProgress, {
        restart: !readUpdatePreferences().askBeforeRestart,
        beforeRestart: inspectUpdateSafety,
      });
    } catch (error) {
      setUpdateProgress({ phase: 'failed', downloadedBytes: 0, contentLength: null });
      setUpdateError(
        error instanceof Error ? error.message : 'Não foi possível instalar a atualização.',
      );
    }
  }, [availableUpdate, inspectUpdateSafety, updateProgress]);

  const retryUpdate = useCallback(() => {
    setUpdateError(null);
    if (updateProgress?.phase === 'ready') {
      void installUpdate();
      return;
    }
    setUpdateProgress(null);
    void installUpdate();
  }, [installUpdate, updateProgress]);

  const removeNode = useCallback(
    (nodeId: string) => {
      setNodes((current) => current.filter((n) => n.id !== nodeId));
      setEdges((current) => current.filter((e) => e.source !== nodeId && e.target !== nodeId));
      void deleteWorkspacePanel(nodeId);
    },
    [setEdges, setNodes],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<Node>[]) => {
      onNodesChangeState(changes);
      for (const change of changes) {
        if (change.type === 'select') {
          setSelectedNodeIds((current) =>
            change.selected
              ? [...new Set([...current, change.id])]
              : current.filter((id) => id !== change.id),
          );
        }
        if (change.type === 'remove') {
          void deleteWorkspacePanel(change.id);
          setSelectedNodeIds((current) => current.filter((id) => id !== change.id));
        }
      }
    },
    [onNodesChangeState],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange<Edge>[]) => {
      onEdgesChangeState(changes);
      for (const change of changes) {
        if (change.type === 'remove') {
          void deleteWorkspaceConnection(change.id);
        }
      }
    },
    [onEdgesChangeState],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const edgeId = `edge-${connection.source}-${connection.target}-${Date.now()}`;
      setEdges((eds) => addEdge({ ...connection, id: edgeId, animated: true }, eds));
      if (activeWorkspace) {
        void saveWorkspaceConnection({
          id: edgeId,
          workspaceId: activeWorkspace.id,
          sourcePanelId: connection.source,
          targetPanelId: connection.target,
        });
      }
    },
    [activeWorkspace, setEdges],
  );

  const onNodeDragStop: OnNodeDrag = useCallback(
    (_event, node) => {
      if (!activeWorkspace) return;
      const existing = nodes.find((n) => n.id === node.id);
      const kind = (existing?.data?.kind as PanelKind) ?? 'note';
      const title = (existing?.data?.title as string) ?? 'Painel';
      void saveWorkspacePanel({
        id: node.id,
        workspaceId: activeWorkspace.id,
        title,
        kind,
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
        width: Number(node.measured?.width ?? node.width ?? 380),
        height: Number(node.measured?.height ?? node.height ?? 280),
        data: (existing?.data as Record<string, unknown>) ?? {},
      });
    },
    [activeWorkspace, nodes],
  );


  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 7000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const activateWorkspace = useCallback(
    async (workspace: Workspace) => {
      setActiveWorkspace(workspace);
      if (!isTauriRuntime) {
        setNodes([]);
        setEdges([]);
        return;
      }
      try {
        const [panels, connections] = await Promise.all([
          loadWorkspacePanels(workspace.id),
          loadWorkspaceConnections(workspace.id),
        ]);
        setNodes(
          panels.map((panel) => ({
            id: panel.id,
            type: 'canvas',
            position: { x: panel.x, y: panel.y },
            style: { width: panel.width, height: panel.height },
            data: { ...panel.data, kind: panel.kind, title: panel.title, onDelete: removeNode },
          })),
        );
        setEdges(
          connections.map((connection) => ({
            id: connection.id,
            source: connection.sourcePanelId,
            target: connection.targetPanelId,
            label: connection.label,
            animated: true,
          })),
        );
      } catch {
        setNodes([]);
        setEdges([]);
      }
    },
    [removeNode, setActiveWorkspace, setEdges, setNodes],
  );

  const openCanvasTab = useCallback(
    (workspace: Workspace) => {
      const api = useWorkspaceTabs.getState();
      const existing = api.tabs.find(
        (tab) => tab.kind === 'canvas' && tab.workspaceId === workspace.id,
      );
      if (existing) api.activate(existing.id);
      else
        api.open({
          kind: 'canvas',
          projectId: workspace.projectId,
          workspaceId: workspace.id,
          title: workspace.name,
        });
      if (useIdeStore.getState().activeWorkspace?.id !== workspace.id) void activateWorkspace(workspace);
    },
    [activateWorkspace],
  );

  const focusCanvas = useCallback(() => {
    const api = useWorkspaceTabs.getState();
    const { activeProject: project, activeWorkspace: workspace } = useIdeStore.getState();
    if (!project) return;
    const scoped = selectProjectTabs(api.tabs, project.id);
    const existing =
      scoped.find((tab) => tab.kind === 'canvas' && tab.workspaceId === workspace?.id) ??
      scoped.find((tab) => tab.kind === 'canvas');
    if (existing) api.activate(existing.id);
    else if (workspace) openCanvasTab(workspace);
  }, [openCanvasTab]);

  const activateProject = useCallback(
    async (project: Project) => {
      setActiveProject(project);
      await touchProject(project.id);
      const loaded = await listWorkspaces(project.id);
      setWorkspacesByProject((current) => ({ ...current, [project.id]: loaded }));
      setWorkspaceOptions(loaded);
      const api = useWorkspaceTabs.getState();
      const remembered = api.tabs.find((tab) => tab.id === api.activeByProject[project.id]);
      const rememberedWorkspace =
        remembered?.kind === 'canvas'
          ? loaded.find((workspace) => workspace.id === remembered.workspaceId)
          : undefined;
      const chosen = rememberedWorkspace ?? loaded[0] ?? null;
      if (chosen) {
        await activateWorkspace(chosen);
        const hasTabs = api.tabs.some((tab) => tab.projectId === project.id && tab.kind !== 'home');
        if (!hasTabs)
          api.open({ kind: 'canvas', projectId: project.id, workspaceId: chosen.id, title: chosen.name });
      } else {
        setActiveWorkspace(null);
        setNodes([]);
        setEdges([]);
      }
    },
    [activateWorkspace, setActiveProject, setActiveWorkspace, setEdges, setNodes],
  );

  // Aba de canvas ativa define qual workspace (canvas) está carregado no ReactFlow.
  useEffect(() => {
    if (currentTab?.kind !== 'canvas' || !currentTab.workspaceId) return;
    if (currentTab.workspaceId === activeWorkspace?.id) return;
    const workspace = (workspacesByProject[currentTab.projectId ?? ''] ?? []).find(
      (item) => item.id === currentTab.workspaceId,
    );
    if (workspace) void activateWorkspace(workspace);
  }, [currentTab?.id, currentTab?.kind, currentTab?.workspaceId, currentTab?.projectId, activeWorkspace?.id, workspacesByProject, activateWorkspace]);

  const createCanvas = useCallback(
    async (project: Project) => {
      try {
        const existing = workspacesByProject[project.id] ?? [];
        const created = await createWorkspace(project.id, `Canvas ${existing.length + 1}`);
        setWorkspacesByProject((current) => ({
          ...current,
          [project.id]: [...(current[project.id] ?? []).filter((item) => item.id !== created.id), created],
        }));
        setWorkspaceOptions((current) => [...current.filter((item) => item.id !== created.id), created]);
        if (useIdeStore.getState().activeProject?.id !== project.id) setActiveProject(project);
        openCanvasTab(created);
      } catch (caught) {
        setNotice(runtimeErrorMessage(caught, 'Não foi possível criar o canvas.'));
      }
    },
    [openCanvasTab, setActiveProject, workspacesByProject],
  );

  const openTerminalTab = useCallback(
    (options: { cwd?: string; sshConnectionId?: string; title?: string } = {}) => {
      const { activeProject: project, activeWorkspace: workspace } = useIdeStore.getState();
      if (!project && !options.sshConnectionId) {
        setNotice('Adicione ou selecione um projeto para abrir um terminal.');
        return;
      }
      useWorkspaceTabs.getState().open({
        kind: 'terminal',
        projectId: project?.id ?? null,
        workspaceId: workspace?.id ?? null,
        title: options.title ?? (options.cwd ? basename(options.cwd) : (project?.name ?? 'Terminal')),
        cwd: options.cwd ?? null,
        sshConnectionId: options.sshConnectionId ?? null,
        sessionId: null,
      });
    },
    [],
  );

  const openChatTab = useCallback((options: { cwd?: string; intent?: ChatLaunchIntent } = {}) => {
    const { activeProject: project, activeWorkspace: workspace } = useIdeStore.getState();
    if (!project) {
      setNotice('Adicione ou selecione um projeto para abrir um chat.');
      return;
    }
    const id = useWorkspaceTabs.getState().open({
      kind: 'chat',
      projectId: project.id,
      workspaceId: workspace?.id ?? null,
      title: `Chat · ${options.cwd ? basename(options.cwd) : project.name}`,
      cwd: options.cwd ?? null,
    });
    const intent = options.intent;
    if (intent) setChatIntents((current) => ({ ...current, [id]: intent }));
  }, []);

  const openHomeTab = useCallback(() => {
    useWorkspaceTabs.getState().open({ kind: 'home', projectId: null, workspaceId: null, title: 'Início' });
  }, []);

  const handleOpenKind = useCallback(
    (kind: SidebarNavKind) => {
      if (kind === 'home') return openHomeTab();
      if (kind === 'canvas') return focusCanvas();
      const api = useWorkspaceTabs.getState();
      const existing = selectProjectTabs(api.tabs, useIdeStore.getState().activeProject?.id ?? null).filter(
        (tab) => tab.kind === kind,
      );
      if (existing.length > 0) api.activate(existing[existing.length - 1].id);
      else if (kind === 'terminal') openTerminalTab();
      else openChatTab();
    },
    [focusCanvas, openChatTab, openHomeTab, openTerminalTab],
  );

  const handleNewInstance = useCallback(
    (kind: Exclude<SidebarNavKind, 'home'>) => {
      if (kind === 'terminal') openTerminalTab();
      else if (kind === 'chat') openChatTab();
      else if (useIdeStore.getState().activeProject) void createCanvas(useIdeStore.getState().activeProject!);
      else setNotice('Adicione ou selecione um projeto para criar um canvas.');
    },
    [createCanvas, openChatTab, openTerminalTab],
  );

  const closeTabNow = useCallback((tab: WorkspaceTab) => {
    if (tab.kind === 'terminal' && tab.sessionId && tab.live)
      void terminateTerminal(tab.sessionId).catch(() => undefined);
    if (tab.kind === 'file') setDiffOriginal(null);
    useWorkspaceTabs.getState().close(tab.id);
    setChatIntents((current) => {
      if (!(tab.id in current)) return current;
      const next = { ...current };
      delete next[tab.id];
      return next;
    });
  }, []);

  const requestCloseTab = useCallback(
    (id: string) => {
      const tab = useWorkspaceTabs.getState().tabs.find((item) => item.id === id);
      if (!tab) return;
      if (tab.kind === 'file' && tab.dirty) {
        setConfirmRequest({
          title: 'Fechar arquivo com alterações?',
          description: `${tab.path ?? tab.title} tem alterações não salvas. Elas serão descartadas.`,
          confirmLabel: 'Descartar e fechar',
          destructive: true,
          onConfirm: () => closeTabNow(tab),
        });
        return;
      }
      if (tab.kind === 'terminal' && tab.live && readTerminalPreferences().confirmCloseRunning) {
        setConfirmRequest({
          title: 'Encerrar o terminal?',
          description:
            'A sessão está ativa. Fechar a aba encerra o shell e qualquer comando ou agente em execução nele.',
          confirmLabel: 'Encerrar e fechar',
          destructive: true,
          onConfirm: () => closeTabNow(tab),
        });
        return;
      }
      closeTabNow(tab);
    },
    [closeTabNow],
  );

  const selectTab = useCallback((id: string) => {
    const tab = useWorkspaceTabs.getState().tabs.find((item) => item.id === id);
    if (tab?.kind === 'file') setDiffOriginal(null);
    useWorkspaceTabs.getState().activate(id);
  }, []);

  const openEditorFile = useCallback(
    (filePath: string, original: string | null = null, line?: number) => {
      const { activeProject: project, activeWorkspace: workspace } = useIdeStore.getState();
      if (!project) return;
      useWorkspaceTabs.getState().open({
        kind: 'file',
        projectId: project.id,
        workspaceId: workspace?.id ?? null,
        title: basename(filePath),
        path: filePath,
      });
      setDiffOriginal(original);
      if (line && Number.isFinite(line) && line > 0)
        setEditorReveal((current) => ({ ...current, [filePath]: Math.floor(line) }));
    },
    [],
  );

  const focusEditor = useCallback(() => {
    const api = useWorkspaceTabs.getState();
    const files = selectProjectTabs(api.tabs, useIdeStore.getState().activeProject?.id ?? null).filter(
      (tab) => tab.kind === 'file',
    );
    const target = files.find((tab) => tab.path === lastFile) ?? files[0];
    if (target) api.activate(target.id);
  }, [lastFile]);

  const patchTab = useCallback<(id: string, patch: Partial<Omit<WorkspaceTab, 'id' | 'kind'>>) => void>(
    (id, patch) => useWorkspaceTabs.getState().patch(id, patch),
    [],
  );

  const showRightTab = useCallback(
    (tab: RightTab) => {
      useRightPanelStore.getState().setTab(useIdeStore.getState().activeWorkspace?.id ?? null, tab);
      setRightOpen(true);
    },
    [setRightOpen],
  );

  /** Ferramentas que saíram do painel direito: agora abrem como aba central. */
  const openTool = useCallback((tool: ToolKind) => {
    const project = useIdeStore.getState().activeProject;
    useWorkspaceTabs.getState().open({
      kind: 'tool',
      tool,
      projectId: project?.id ?? null,
      workspaceId: useIdeStore.getState().activeWorkspace?.id ?? null,
      title: TOOL_TITLES[tool],
    });
  }, []);

  const handlePathChange = useCallback((change: PathChange) => {
    const api = useWorkspaceTabs.getState();
    const affected = api.tabs.filter(
      (tab) => tab.kind === 'file' && tab.path && (tab.path === change.from || tab.path.startsWith(`${change.from}/`)),
    );
    for (const tab of affected) {
      if (change.type === 'delete') api.close(tab.id);
      else {
        const next = `${change.to}${(tab.path as string).slice(change.from.length)}`;
        api.patch(tab.id, { path: next, title: basename(next) });
      }
    }
    if (change.type === 'delete' && affected.length > 0) setDiffOriginal(null);
  }, []);

  /** Impede renomear/mover/excluir caminhos com arquivos abertos e não salvos. */
  const guardPath = useCallback((path: string): string | null => {
    const dirty = useWorkspaceTabs.getState().tabs.find(
      (tab) => tab.kind === 'file' && tab.dirty && tab.path && (tab.path === path || tab.path.startsWith(`${path}/`)),
    );
    return dirty ? `Salve ou feche “${dirty.path}” antes de alterar este caminho.` : null;
  }, []);

  /** Atalho para telas antigas: duplo clique em nós do canvas leva à ferramenta equivalente. */
  const openToolForNode = useCallback(
    (kind: string | undefined) => {
      if (kind === 'project') showRightTab('files');
      else if (kind === 'git') showRightTab('git');
      else if (kind === 'editor') focusEditor();
      else if (kind === 'agent') openTool('agents');
      else if (kind === 'terminal') openTerminalTab();
      else if (kind === 'tasks') openTool('tasks');
      else if (kind === 'browser') openTool('browser');
      else if (kind === 'note') openTool('notes');
    },
    [focusEditor, openTerminalTab, openTool, showRightTab],
  );

  const openSshTerminal = useCallback(
    (connectionId: string) => {
      void listSshConnections()
        .then((connections) => connections.find((item) => item.id === connectionId)?.name)
        .catch(() => undefined)
        .then((name) =>
          openTerminalTab({ sshConnectionId: connectionId, title: name ? `ssh · ${name}` : 'ssh' }),
        );
    },
    [openTerminalTab],
  );

  const openSettings = useCallback((section?: string) => {
    setSettingsCategory(SETTINGS_SHORTCUT_CATEGORIES[section ?? ''] ?? 'general');
    setView('settings');
  }, []);

  const retrySettingsLoad = useCallback(() => {
    setSettingsPageView(() => createSettingsPage());
    setSettingsLoadAttempt((attempt) => attempt + 1);
  }, []);

  const restartApp = useCallback(() => {
    const doRestart = () => void relaunch().catch((caught) => setNotice(runtimeErrorMessage(caught, 'Não foi possível reiniciar o app.')));
    if (!isTauriRuntime) return setNotice('Reiniciar o app só está disponível na janela desktop.');
    if (dirtyFileCount > 0 || liveTerminalCount > 0) {
      setConfirmRequest({
        title: 'Reiniciar a Cactos IDE?',
        description: `${dirtyFileCount > 0 ? `${dirtyFileCount} arquivo(s) com alterações não salvas serão descartados. ` : ''}${liveTerminalCount > 0 ? `${liveTerminalCount} terminal(is) ativo(s) serão encerrados.` : ''}`.trim(),
        confirmLabel: 'Reiniciar',
        destructive: true,
        onConfirm: doRestart,
      });
      return;
    }
    doRestart();
  }, [dirtyFileCount, liveTerminalCount]);

  const handleProjectAdded = useCallback(
    async (project: Project) => {
      setProjects([...useIdeStore.getState().projects.filter((item) => item.id !== project.id), project]);
      await activateProject(project);
      setGitRefreshToken((token) => token + 1);
    },
    [activateProject, setProjects],
  );

  const handleWorktreeCreated = useCallback(
    async ({ project, worktree, openTerminal, agentProvider }: WorktreeCreated) => {
      setGitRefreshToken((token) => token + 1);
      if (useIdeStore.getState().activeProject?.id !== project.id) await activateProject(project);
      if (openTerminal) openTerminalTab({ cwd: worktree.path });
      if (agentProvider) openChatTab({ cwd: worktree.path, intent: { provider: agentProvider, prompt: '' } });
    },
    [activateProject, openChatTab, openTerminalTab],
  );

  const openWorktreeAsProject = useCallback(
    async (project: Project, item: WorktreeItem) => {
      try {
        const label = item.branch ? `${project.name} · ${item.branch}` : basename(item.path);
        await handleProjectAdded(await addExistingProject(item.path, label));
      } catch (caught) {
        setNotice(runtimeErrorMessage(caught, 'Não foi possível abrir o worktree como projeto.'));
      }
    },
    [handleProjectAdded],
  );

  const handleApplyTemplate = useCallback(
    (template: TemplatePreset) => {
      const presetNodes = templateNodes(template, activeProject);
      const presetEdges: Edge[] = presetNodes.slice(1).map((node, index) => ({
        id: `template-edge-${crypto.randomUUID()}-${index}`,
        source: presetNodes[index].id,
        target: node.id,
        animated: true,
      }));

      if (activeWorkspace) {
        void (async () => {
          await Promise.all([
            ...nodes.map((node) => deleteWorkspacePanel(node.id)),
            ...edges.map((edge) => deleteWorkspaceConnection(edge.id)),
          ]);
          await Promise.all(
            presetNodes.map((node) =>
              saveWorkspacePanel({
                id: node.id,
                workspaceId: activeWorkspace.id,
                title: String(node.data.title ?? 'Painel'),
                kind: (node.data.kind as PanelKind) ?? 'note',
                x: node.position.x,
                y: node.position.y,
                width: Number(node.style?.width ?? 380),
                height: Number(node.style?.height ?? 280),
                data: node.data as Record<string, unknown>,
              }),
            ),
          );
          await Promise.all(
            presetEdges.map((edge) =>
              saveWorkspaceConnection({
                id: edge.id,
                workspaceId: activeWorkspace.id,
                sourcePanelId: edge.source,
                targetPanelId: edge.target,
                ...(typeof edge.label === 'string' ? { label: edge.label } : {}),
              }),
            ),
          );
        })();
      }

      setNodes(
        presetNodes.map((n) => ({
          ...n,
          data: {
            ...n.data,
            onDelete: removeNode,
          },
        })),
      );
      setEdges(presetEdges);
      focusCanvas();
    },
    [activeProject, activeWorkspace, edges, focusCanvas, nodes, removeNode, setEdges, setNodes],
  );

  const addCanvasPanel = useCallback(
    (kind: PanelKind) => {
      const titles: Record<PanelKind, string> = {
        agent: 'Novo agente',
        terminal: 'Terminal',
        editor: 'Editor',
        note: 'Nota',
        git: 'Git',
        browser: 'Browser',
        tasks: 'Tarefas',
        'external-task': 'Tarefa externa',
      };
      const id = `panel-${crypto.randomUUID()}`;
      const position = {
        x: 80 + (nodes.length % 4) * 460,
        y: 80 + Math.floor(nodes.length / 4) * 320,
      };
      const data = { kind, title: titles[kind], onDelete: removeNode };
      const node: Node = { id, type: 'canvas', position, style: { width: 380, height: 280 }, data };
      setNodes((current) => [...current, node]);
      if (activeWorkspace) {
        void saveWorkspacePanel({
          id,
          workspaceId: activeWorkspace.id,
          title: titles[kind],
          kind,
          x: position.x,
          y: position.y,
          width: 380,
          height: 280,
          data,
        });
      }
    },
    [activeWorkspace, nodes.length, removeNode, setNodes],
  );

  const autoLayoutCanvas = useCallback(() => {
    const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
    const laidOut = nodes.map((node, index) => {
      const position = { x: (index % columns) * 480, y: Math.floor(index / columns) * 320 };
      if (activeWorkspace) {
        const kind = (node.data.kind as PanelKind) ?? 'note';
        void saveWorkspacePanel({
          id: node.id,
          workspaceId: activeWorkspace.id,
          title: String(node.data.title ?? 'Painel'),
          kind,
          x: position.x,
          y: position.y,
          width: Number(node.measured?.width ?? node.width ?? 380),
          height: Number(node.measured?.height ?? node.height ?? 280),
          data: node.data as Record<string, unknown>,
        });
      }
      return { ...node, position };
    });
    setNodes(laidOut);
  }, [activeWorkspace, nodes, setNodes]);


  useEffect(() => {
    applySavedAppearance();
    const updatePreferences = (event: Event) => {
      const customEvent = event as CustomEvent<CanvasPreferences>;
      setCanvasPreferences({
        snapToGrid: customEvent.detail.snapToGrid,
        minimap: customEvent.detail.minimap,
      });
    };
    window.addEventListener('cactos-ide:preferences', updatePreferences);
    return () => window.removeEventListener('cactos-ide:preferences', updatePreferences);
  }, []);

  useEffect(() => {
    if (!isTauriRuntime) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const preferences = readUpdatePreferences();
      if (!preferences.autoCheck) return;
      void checkForUpdatesWithRetry()
        .then(async (result) => {
          if (cancelled || !result.available || !result.version || !preferences.notify) return;
          const safety = await getUpdateSafety().catch(() => null);
          if (cancelled) return;
          setAvailableUpdate(result);
          setUpdateSafety(safety);
        })
        .catch(() => {
          // Endpoint indisponível não bloqueia a abertura do workspace.
        });
    }, 1_500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setEditorStateHydrated(false);
    if (!activeWorkspace || !activeProject) {
      setEditorStateHydrated(true);
      return () => {
        cancelled = true;
      };
    }
    const hydratedProjectId = activeProject.id;
    const hydratedWorkspaceId = activeWorkspace.id;
    void loadEditorState(hydratedWorkspaceId)
      .then((state) => {
        if (cancelled) return;
        const api = useWorkspaceTabs.getState();
        for (const path of state?.openFiles ?? [])
          api.open(
            { kind: 'file', projectId: hydratedProjectId, workspaceId: hydratedWorkspaceId, title: basename(path), path },
            { activate: false },
          );
        setEditorStateHydrated(true);
      })
      .catch(() => {
        if (!cancelled) setEditorStateHydrated(true);
      });
    return () => {
      cancelled = true;
    };
    // Hidratar somente ao trocar de projeto/workspace.
  }, [activeWorkspace?.id, activeProject?.id]);

  const filePathsKey = filePaths.join('\n');
  useEffect(() => {
    if (!activeWorkspace || !editorStateHydrated) return;
    void saveEditorState(activeWorkspace.id, { openFiles: filePaths, activeFile });
    // filePathsKey representa filePaths sem disparar a cada mudança de aba.
  }, [activeFile, activeWorkspace?.id, editorStateHydrated, filePathsKey]);

  useEffect(() => {
    const openAgentChat = (event: Event) => {
      const detail = (event as CustomEvent<{ provider: string; prompt: string }>).detail;
      const provider =
        detail.provider === 'google'
          ? 'gemini'
          : detail.provider === 'anthropic'
            ? 'claude'
            : 'codex';
      openChatTab({ intent: { provider, prompt: detail.prompt } });
    };
    window.addEventListener('cactos-ide:open-agent-chat', openAgentChat);
    return () => window.removeEventListener('cactos-ide:open-agent-chat', openAgentChat);
  }, [openChatTab]);

  useEffect(() => {
    const addExternalTask = (event: Event) => {
      const parsed = externalTaskSchema.safeParse((event as CustomEvent<unknown>).detail);
      if (!parsed.success) return;
      const task = parsed.data;
      const id = `external-task-${task.id}`;
      const data = {
        kind: 'external-task',
        title: task.title,
        provider: task.provider,
        connectionId: task.connectionId,
        externalId: task.externalId,
        externalUrl: task.externalUrl,
        containerId: task.containerId,
        cactosProjectId: task.cactosProjectId,
        cactosWorkspaceId: task.cactosWorkspaceId,
        description: task.description,
        status: task.status,
        capabilities: task.capabilities,
        taskId: task.id,
        onDelete: removeNode,
      };
      setNodes((current) => {
        if (current.some((node) => node.id === id)) return current;
        const position = {
          x: 80 + (current.length % 4) * 460,
          y: 80 + Math.floor(current.length / 4) * 320,
        };
        if (activeWorkspace)
          void saveWorkspacePanel({
            id,
            workspaceId: activeWorkspace.id,
            title: data.title,
            kind: 'external-task',
            x: position.x,
            y: position.y,
            width: 300,
            height: 190,
            data,
          });
        return [
          ...current,
          { id, type: 'canvas', position, style: { width: 300, height: 190 }, data },
        ];
      });
      focusCanvas();
    };
    window.addEventListener('cactos-ide:add-external-task', addExternalTask);
    return () => window.removeEventListener('cactos-ide:add-external-task', addExternalTask);
  }, [activeWorkspace, focusCanvas, removeNode, setNodes]);

  useEffect(() => {
    if (!activeProject || !isTauriRuntime) {
      setAgentSessions([]);
      return;
    }
    let disposed = false;
    const refreshSessions = () => {
      void listAgentSessions(activeProject.path)
        .then((sessions) => {
          if (!disposed) setAgentSessions(sessions);
        })
        .catch(() => {
          if (!disposed) setAgentSessions([]);
        });
    };
    refreshSessions();
    let unlistenEvent: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    void listen<unknown>('agent-event', (event) => {
      const parsed = parseAgentEvent(event.payload);
      if (parsed.eventType.includes('thread.started')) refreshSessions();
    }).then((cleanup) => {
      if (disposed) cleanup();
      else unlistenEvent = cleanup;
    });
    void listen('agent-session-exit', refreshSessions).then((cleanup) => {
      if (disposed) cleanup();
      else unlistenExit = cleanup;
    });
    return () => {
      disposed = true;
      unlistenEvent?.();
      unlistenExit?.();
    };
  }, [activeProject?.path]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await initializeRuntime();
      const list = await listProjects();
      if (cancelled) return;
      setProjects(list);
      const workspaceEntries = await Promise.all(
        list.map(async (project) => [project.id, await listWorkspaces(project.id)] as const),
      );
      if (cancelled) return;
      const loadedWorkspacesByProject = Object.fromEntries(workspaceEntries);
      setWorkspacesByProject(loadedWorkspacesByProject);
      useWorkspaceTabs.getState().prune({
        projectIds: list.map((project) => project.id),
        workspaceIds: workspaceEntries.flatMap(([, items]) => items.map((item) => item.id)),
      });
      // Sem "reabrir o projeto mais recente", o app inicia na Home limpa (os projetos seguem como recentes).
      const defaultProj = useStartupStore.getState().onboarding.choices.restoreLastProject ? list[0] : undefined;
      setActiveProject(defaultProj ?? null);
      if (!defaultProj) {
        setWorkspaceOptions([]);
        setActiveWorkspace(null);
        setNodes([]);
        setEdges([]);
        return;
      }
      const available = loadedWorkspacesByProject[defaultProj.id] ?? [];
      setWorkspaceOptions(available);
      const api = useWorkspaceTabs.getState();
      const remembered = api.tabs.find((tab) => tab.id === api.activeByProject[defaultProj.id]);
      const chosen =
        (remembered?.kind === 'canvas' && available.find((item) => item.id === remembered.workspaceId)) ||
        available[0] ||
        null;
      if (!chosen) {
        setActiveWorkspace(null);
        return;
      }
      await activateWorkspace(chosen);
      if (!api.tabs.some((tab) => tab.projectId === defaultProj.id && tab.kind !== 'home'))
        api.open({ kind: 'canvas', projectId: defaultProj.id, workspaceId: chosen.id, title: chosen.name });
    })()
      .catch((caught: unknown) => {
        if (!cancelled) setNotice(runtimeErrorMessage(caught, 'Não foi possível carregar os projetos.'));
      })
      .finally(() => {
        if (cancelled) return;
        setBooted(true);
        bootMark('startup-ready');
      });
    return () => {
      cancelled = true;
    };
  }, [activateWorkspace, setActiveProject, setActiveWorkspace, setEdges, setNodes, setProjects]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveShortcut(event);
      if (!action) return;
      if (view === 'settings' && action !== 'open-settings') return;
      const cycle = (step: number) => {
        if (scopedTabs.length < 2 || !currentTab) return;
        const index = scopedTabs.findIndex((tab) => tab.id === currentTab.id);
        selectTab(scopedTabs[(index + step + scopedTabs.length) % scopedTabs.length].id);
      };
      switch (action) {
        case 'command-palette':
          event.preventDefault();
          setCommandOpen((open) => !open);
          break;
        case 'quick-open':
          event.preventDefault();
          setCommandOpen(true);
          break;
        case 'toggle-sidebar':
          event.preventDefault();
          toggleSidebar();
          break;
        case 'toggle-right-panel':
          event.preventDefault();
          toggleRight();
          break;
        case 'open-settings':
          event.preventDefault();
          setView((current) => (current === 'settings' ? 'workspace' : 'settings'));
          break;
        case 'new-terminal':
          event.preventDefault();
          openTerminalTab();
          break;
        case 'close-tab':
          if (!currentTab) break;
          event.preventDefault();
          requestCloseTab(currentTab.id);
          break;
        case 'next-tab':
          event.preventDefault();
          cycle(1);
          break;
        case 'previous-tab':
          event.preventDefault();
          cycle(-1);
          break;
        case 'right-files':
        case 'right-git':
        case 'right-processes':
          event.preventDefault();
          showRightTab(action === 'right-files' ? 'files' : action === 'right-git' ? 'git' : 'processes');
          break;
        case 'global-terminal':
          event.preventDefault();
          toggleGlobalTerminal();
          break;
        case 'select-tab': {
          const target = scopedTabs[Number(event.key) - 1];
          if (target) {
            event.preventDefault();
            selectTab(target.id);
          }
          break;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentTab, openTerminalTab, requestCloseTab, scopedTabs, selectTab, showRightTab, toggleGlobalTerminal, toggleRight, toggleSidebar, view]);

  useRestoreTerminals(activeProject, activeWorkspace);

  const nodeTypes = useMemo(() => ({ canvas: CanvasNode }), []);

  const projectOf = (tab: WorkspaceTab): Project | null =>
    projects.find((item) => item.id === tab.projectId) ?? activeProject;

  const renderTab = (tab: WorkspaceTab) => {
    if (tab.kind === 'home')
      return (
        <HomeView
          projects={projects}
          workspaces={workspaceOptions}
          activeProject={activeProject}
          onSelectWorkspace={(workspace, project) => {
            setActiveProject(project);
            openCanvasTab(workspace);
          }}
          onOpenNewProject={() => setAddProjectMode('menu')}
          onOpenClone={() => setAddProjectMode('clone')}
          onApplyTemplate={handleApplyTemplate}
        />
      );
    if (tab.kind === 'tool' && tab.tool) {
      const toolProject = projectOf(tab);
      return (
        <div className="cx-tool-tab">
          {tab.tool === 'tasks' && <TaskHubPane project={toolProject} workspace={activeWorkspace} />}
          {tab.tool === 'agents' && <AgentsPanel project={toolProject} />}
          {tab.tool === 'workflows' && <WorkflowPanel project={toolProject} workspace={activeWorkspace} />}
          {tab.tool === 'browser' && <BrowserPane project={toolProject} />}
          {tab.tool === 'notes' && <NotesPane project={toolProject} />}
          {tab.tool === 'logs' && <LogsPane project={toolProject} />}
          {tab.tool === 'debug' && <DebugPanel project={toolProject} activeFile={activeFile} onOpenFile={(filePath, line) => openEditorFile(filePath, null, line)} />}
        </div>
      );
    }
    if (tab.kind === 'terminal') return <TerminalTab tab={tab} project={projectOf(tab)} onPatch={patchTab} />;
    if (tab.kind === 'chat')
      return (
        <ChatTab
          tab={tab}
          project={projectOf(tab)}
          workspace={activeWorkspace}
          intent={chatIntents[tab.id]}
        />
      );
    if (tab.kind === 'file' && tab.path) {
      const filePath = tab.path;
      return (
        <EditorPane
          project={projectOf(tab)}
          filePath={filePath}
          openFiles={filePaths}
          revealLine={editorReveal[filePath] ?? null}
          diffOriginal={activeFile === filePath ? diffOriginal : null}
          showTabs={false}
          onSelectFile={(path) => {
            const target = useWorkspaceTabs.getState().tabs.find((item) => item.kind === 'file' && item.path === path);
            if (target) selectTab(target.id);
          }}
          onCloseFile={(path) => {
            const target = useWorkspaceTabs.getState().tabs.find((item) => item.kind === 'file' && item.path === path);
            if (target) requestCloseTab(target.id);
          }}
          onDirtyChange={(dirty) => patchTab(tab.id, { dirty })}
          onExitDiff={() => setDiffOriginal(null)}
        />
      );
    }
    return (
                    <main
                      className="relative h-full min-w-0 overflow-hidden bg-background"
                      onDragOver={(event) => {
                        if (event.dataTransfer.types.includes(EXTERNAL_TASK_DRAG_TYPE))
                          event.preventDefault();
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        const task = parseExternalTaskDrag(event.dataTransfer);
                        if (task)
                          window.dispatchEvent(
                            new CustomEvent('cactos-ide:add-external-task', {
                              detail: externalTaskSchema.parse(task),
                            }),
                          );
                      }}
                    >
                      <div className="relative h-full w-full">
                        <ReactFlow
                          nodes={nodes}
                          edges={edges}
                          onNodesChange={onNodesChange}
                          onEdgesChange={onEdgesChange}
                          onConnect={onConnect}
                          onNodeDragStop={onNodeDragStop}
                          onNodeDoubleClick={(_event, node) => openToolForNode(node.data.kind as string | undefined)}
                          nodeTypes={nodeTypes}
                          fitView
                          fitViewOptions={{ padding: 0.28, minZoom: 0.2, maxZoom: 0.7 }}
                          snapToGrid={canvasPreferences.snapToGrid}
                          snapGrid={[18, 18]}
                          minZoom={0.2}
                          maxZoom={2}
                          defaultEdgeOptions={{ animated: true }}
                        >
                          <CanvasInitialFit
                            key={activeWorkspace?.id ?? activeProject?.id ?? 'empty'}
                            nodeCount={nodes.length}
                          />
                          <Panel position="top-left" className="!m-3">
                            <CanvasToolbar
                              selectedCount={selectedNodeIds.length}
                              onAdd={addCanvasPanel}
                              onAutoLayout={autoLayoutCanvas}
                              onDeleteSelected={() => {
                                for (const id of selectedNodeIds) removeNode(id);
                                setSelectedNodeIds([]);
                              }}
                            />
                          </Panel>
                          <Background gap={18} size={1} color="oklch(30% .01 260)" />
                          {canvasPreferences.minimap && (
                            <MiniMap pannable zoomable position="top-right" />
                          )}
                          <Controls showInteractive={false} position="bottom-left" />
                        </ReactFlow>
                      </div>
                    </main>
    );
  };

  const commands: Array<{ id: string; label: string; icon: LucideIcon; run: () => void }> = [
    { id: 'home', label: 'Ir para Início e templates', icon: LayoutGrid, run: openHomeTab },
    { id: 'close-project', label: 'Fechar projeto e voltar à Home', icon: LayoutGrid, run: () => closeProject() },
    { id: 'canvas', label: 'Abrir Canvas', icon: LayoutGrid, run: () => handleOpenKind('canvas') },
    { id: 'terminal', label: 'Novo terminal', icon: SquareTerminal, run: () => openTerminalTab() },
    { id: 'chat', label: 'Novo chat', icon: Users, run: () => openChatTab() },
    { id: 'agents', label: 'Abrir sala de agentes', icon: Users, run: () => openTool('agents') },
    { id: 'tasks', label: 'Abrir Tarefas (Task Hub)', icon: ListTodo, run: () => openTool('tasks') },
    { id: 'workflows', label: 'Abrir Workflows', icon: Workflow, run: () => openTool('workflows') },
    { id: 'debug', label: 'Abrir depuração (DAP)', icon: Bug, run: () => openTool('debug') },
    { id: 'browser', label: 'Abrir navegador integrado', icon: Search, run: () => openTool('browser') },
    { id: 'notes', label: 'Abrir notas e contexto compartilhado', icon: Search, run: () => openTool('notes') },
    { id: 'logs', label: 'Abrir logs dos agentes', icon: Search, run: () => openTool('logs') },
    { id: 'right-files', label: 'Painel direito: Arquivos', icon: FolderTree, run: () => showRightTab('files') },
    { id: 'right-git', label: 'Painel direito: Git', icon: GitBranch, run: () => showRightTab('git') },
    { id: 'right-processes', label: 'Painel direito: Processos e portas', icon: Activity, run: () => showRightTab('processes') },
    { id: 'global-terminal', label: 'Terminal global', icon: SquareTerminal, run: toggleGlobalTerminal },
    { id: 'worktree', label: 'Criar worktree…', icon: GitBranch, run: () => setWorktreeDialog({ projectId: activeProject?.id ?? null }) },
    { id: 'project', label: 'Adicionar projeto…', icon: Plus, run: () => setAddProjectMode('menu') },
    { id: 'run', label: 'Executar processo no projeto…', icon: Play, run: () => setRunDialogOpen(true) },
    { id: 'settings', label: 'Abrir configurações', icon: SlidersHorizontal, run: () => openSettings() },
  ];
  const filteredCommands = commands.filter((command) =>
    command.label.toLocaleLowerCase().includes(commandQuery.trim().toLocaleLowerCase()),
  );

  // Fechar projeto só o oculta: abas, terminais e arquivos continuam vivos e voltam ao reabrir (nada é destruído).
  function closeProject() {
    setActiveProject(null);
    setActiveWorkspace(null);
    setWorkspaceOptions([]);
    setNodes([]);
    setEdges([]);
    setView('workspace');
  }

  const showEmptyHome = booted && activeProject === null;

  const runHomeAction = async (action: HomeAction) => {
    setHomeError(null);
    if (action === 'clone') return setAddProjectMode('clone');
    if (action === 'create') return setAddProjectMode('create');
    if (action === 'ssh') {
      const hosts = await listSshConnections().catch(() => []);
      if (hosts.length === 0) {
        setHomeError('Nenhum host SSH cadastrado. Cadastre um host em Configurações → Remote SSH e hosts; nenhuma conexão é aberta sem sua ação.');
        return;
      }
      return setAddProjectMode('remote-folder');
    }
    if (!isTauriRuntime) return setHomeError('Selecionar pastas exige a janela desktop da Cactos IDE.');
    setHomeBusy('open');
    try {
      const selected = await selectDirectory('Escolher a pasta do projeto');
      if (selected) await handleProjectAdded(await addExistingProject(selected, basename(selected)));
    } catch (caught) {
      setHomeError(runtimeErrorMessage(caught, 'Não foi possível abrir a pasta (verifique se ela existe e se há permissão de acesso).'));
    } finally {
      setHomeBusy(null);
    }
  };

  const reopenFromHome = async (project: Project) => {
    setHomeError(null);
    try {
      await activateProject(project);
    } catch (caught) {
      setActiveProject(null);
      setHomeError(runtimeErrorMessage(caught, `Não foi possível reabrir ${project.name}. A pasta pode ter sido movida ou o host SSH estar desconectado.`));
    }
  };

  if (!booted) return <StartupSplash label="Carregando interface…" />;

  return (
    <>
      {showEmptyHome && view === 'workspace' && (
        <EmptyWorkspaceHome
          projects={projects}
          pendingSetup={pendingSetup}
          error={homeError}
          busy={homeBusy}
          onAction={(action) => void runHomeAction(action)}
          onOpenProject={(project) => void reopenFromHome(project)}
          onOpenSettings={() => openSettings()}
          onContinueSetup={() => {
            // Integrações primeiro; a revisão da importação do VS Code só some depois de aberta (nada é importado sem prévia).
            if (pendingSetup.some((label) => label !== VSCODE_IMPORT_LABEL)) return openSettings('integrations');
            useStartupStore.getState().updateChoices({ vscodeImport: false });
            openSettings('privacy');
          }}
          onPersonalize={() => useStartupStore.getState().reopenPersonalization()}
          onDismissError={() => setHomeError(null)}
        />
      )}
      <div className="cx-view" hidden={view === 'settings' || showEmptyHome}>
        <AppShell
          sidebar={
            <Sidebar
              activeKind={currentTab?.kind ?? null}
              tasksActive={currentTab?.kind === 'tool' && currentTab.tool === 'tasks'}
              projects={projects}
              activeProject={activeProject}
              workspacesByProject={workspacesByProject}
              activeWorkspace={activeWorkspace}
              agentSessions={agentSessions}
              gitRefreshToken={gitRefreshToken}
              onSearch={() => setCommandOpen(true)}
              onOpenTasks={() => openTool('tasks')}
              onOpenKind={handleOpenKind}
              onNewInstance={handleNewInstance}
              onProjectSelect={(project) => void activateProject(project)}
              onWorkspaceSelect={(workspace, project) => {
                void (async () => {
                  if (activeProject?.id !== project.id) setActiveProject(project);
                  openCanvasTab(workspace);
                })();
              }}
              onCreateWorkspace={(project) => void createCanvas(project)}
              onAddProject={() => setAddProjectMode('menu')}
              onCreateWorktree={(project) => setWorktreeDialog({ projectId: project.id })}
              onOpenWorktreeTerminal={(project, path) => {
                if (activeProject?.id !== project.id) setActiveProject(project);
                openTerminalTab({ cwd: path });
              }}
              onOpenWorktreeAsProject={(project, item) => void openWorktreeAsProject(project, item)}
              onOpenAgents={() => openTool('agents')}
              onCloseProject={closeProject}
              onOpenSettings={openSettings}
              onRestart={restartApp}
            />
          }
          centerTitlebar={
            <>
              <WorkspaceTabBar
                tabs={scopedTabs}
                activeTabId={currentTab?.id ?? null}
                canCreate={Boolean(activeProject)}
                onSelect={selectTab}
                onClose={requestCloseTab}
                onReorder={(from, to) => useWorkspaceTabs.getState().reorder(from, to)}
                onCreate={handleNewInstance}
              />
              <span data-tauri-drag-region className="cx-spacer" />
              <IconButton
                label="Executar comando no projeto"
                disabled={!activeProject}
                onClick={() => setRunDialogOpen(true)}
              >
                <Play size={15} aria-hidden />
              </IconButton>
            </>
          }
          center={
            <CenterWorkspace
              tabs={scopedTabs}
              activeTabId={currentTab?.id ?? null}
              slotOf={(tab) => (tab.kind === 'canvas' ? 'canvas' : tab.id)}
              renderTab={renderTab}
            />
          }
          rightTitlebar={
            <RightPanelTabs active={rightTab} onChange={showRightTab} />
          }
          right={
            <RightPanelShell
              project={activeProject}
              projects={projects}
              activeTab={rightTab}
              onOpenFile={(filePath, line) => openEditorFile(filePath, null, line)}
              onOpenDiff={(filePath, original) => openEditorFile(filePath, original)}
              onPathChange={handlePathChange}
              guardPath={guardPath}
            />
          }
          footer={
            <StatusBar
              project={activeProject}
              agentSessions={agentSessions}
              terminalCount={terminalCount}
              nodeCount={nodes.length}
              edgeCount={edges.length}
              updateVersion={availableUpdate?.version ?? null}
              onOpenGit={() => showRightTab('git')}
              onOpenUpdate={() => openSettings('updates')}
              onOpenHosts={() => openSettings('remote')}
              onOpenSshTerminal={openSshTerminal}
            />
          }
        />
      </div>

      {view === 'settings' && (
        <SettingsLoadBoundary
          key={settingsLoadAttempt}
          onRetry={retrySettingsLoad}
          onBack={() => setView('workspace')}
        >
          <Suspense fallback={<div className="cx-settings-loading" role="status">Carregando configurações…</div>}>
            <SettingsPageView
              projectPath={activeProject?.path ?? null}
              dirtyFileCount={dirtyFileCount}
              initialCategory={settingsCategory}
              onBack={() => setView('workspace')}
              onOpenTaskHub={() => {
                setView('workspace');
                openTool('tasks');
              }}
              onOpenAgentsRoom={() => {
                setView('workspace');
                openTool('agents');
              }}
              onOpenSshTerminal={(connectionId) => {
                setView('workspace');
                openSshTerminal(connectionId);
              }}
              onSshProjectCreated={(project) => {
                setView('workspace');
                void handleProjectAdded(project);
              }}
            />
          </Suspense>
        </SettingsLoadBoundary>
      )}

      <Modal
        open={commandOpen}
        onOpenChange={(open) => {
          setCommandOpen(open);
          if (!open) setCommandQuery('');
        }}
        title="Buscar ou executar"
        width={520}
      >
        <div className="cx-search-input">
          <Search size={15} aria-hidden />
          <input
            autoFocus
            value={commandQuery}
            onChange={(event) => setCommandQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && filteredCommands[0]) {
                setCommandOpen(false);
                setCommandQuery('');
                filteredCommands[0].run();
              }
            }}
            placeholder="Digite um comando…"
            aria-label="Comando"
          />
        </div>
        <ul className="cx-command-list" aria-label="Comandos">
          {filteredCommands.map(({ id, label, icon: Icon, run }) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => {
                  setCommandOpen(false);
                  setCommandQuery('');
                  run();
                }}
              >
                <Icon size={14} aria-hidden /> {label}
              </button>
            </li>
          ))}
          {filteredCommands.length === 0 && <li className="cx-hint cx-pad">Nenhum comando encontrado.</li>}
        </ul>
      </Modal>

      <GlobalTerminalWindow />
      {!showEmptyHome && <GlobalTerminalLauncher />}
      <AddProjectDialog
        open={addProjectMode !== null}
        initialMode={addProjectMode ?? 'menu'}
        onOpenChange={(open) => !open && setAddProjectMode(null)}
        onProjectAdded={handleProjectAdded}
      />
      <CreateWorktreeDialog
        open={worktreeDialog !== null}
        onOpenChange={(open) => !open && setWorktreeDialog(null)}
        projects={projects}
        initialProjectId={worktreeDialog?.projectId ?? activeProject?.id ?? null}
        onCreated={handleWorktreeCreated}
      />
      <ConfirmDialog
        open={confirmRequest !== null}
        title={confirmRequest?.title ?? ''}
        description={confirmRequest?.description ?? ''}
        confirmLabel={confirmRequest?.confirmLabel}
        destructive={confirmRequest?.destructive}
        onCancel={() => setConfirmRequest(null)}
        onConfirm={() => {
          const request = confirmRequest;
          setConfirmRequest(null);
          request?.onConfirm();
        }}
      />

      {availableUpdate && (
        <UpdateDialog
          update={availableUpdate}
          progress={updateProgress}
          safety={updateSafety}
          dirtyFileCount={dirtyFileCount}
          error={updateError}
          onInstall={() => void installUpdate()}
          onCheckSafety={() => void inspectUpdateSafety()}
          onLater={closeUpdateDialog}
          onRetry={retryUpdate}
        />
      )}

      <Modal open={runDialogOpen} onOpenChange={setRunDialogOpen} title="Executar processo" description="O comando roda no diretório do projeto, sem shell intermediário." width={480}>
        <form
          className="cx-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!activeProject || !runCommand.trim()) return;
            setRunError('');
            try {
              if (!isTauriRuntime) throw new Error('Execute processos pela janela desktop da Cactos IDE.');
              await startProcess(activeProject.path, runCommand.trim());
              setRunDialogOpen(false);
              showRightTab('processes');
            } catch (caught) {
              setRunError(runtimeErrorMessage(caught, 'Não foi possível iniciar o processo.'));
            }
          }}
        >
          <label className="cx-field">
            <span className="cx-label">Comando</span>
            <input className="cx-input cx-mono" autoFocus value={runCommand} onChange={(event) => setRunCommand(event.target.value)} placeholder="pnpm dev" spellCheck={false} />
          </label>
          {runError && <p role="alert" className="cx-form-error">{runError}</p>}
          {!activeProject && <p className="cx-hint">Selecione um projeto antes de executar.</p>}
          {!isTauriRuntime && <p className="cx-hint">Execução de processos exige a janela desktop.</p>}
          <div className="cx-modal-footer">
            <button type="button" className="cx-button" onClick={() => setRunDialogOpen(false)}>Cancelar</button>
            <button type="submit" className="cx-button cx-button--primary" disabled={!isTauriRuntime || !activeProject || !runCommand.trim()}>Executar</button>
          </div>
        </form>
      </Modal>

      {notice && (
        <div className="cx-toast" role="alert">
          <span>{notice}</span>
          <button type="button" aria-label="Dispensar aviso" onClick={() => setNotice(null)}>×</button>
        </div>
      )}
    </>
  );
}

function ChatTab({
  tab,
  project,
  workspace,
  intent,
}: {
  tab: WorkspaceTab;
  project: Project | null;
  workspace: Workspace | null;
  intent?: ChatLaunchIntent;
}) {
  const effectiveProject = useMemo(
    () => (project && tab.cwd ? { ...project, path: tab.cwd } : project),
    // Objeto estável: o chat reage a mudanças de projeto.
    [project?.id, project?.path, tab.cwd],
  );
  return (
    <ChatWorkspace
      project={effectiveProject}
      workspace={workspace}
      initialProvider={intent?.provider}
      initialPrompt={intent?.prompt || undefined}
    />
  );
}
