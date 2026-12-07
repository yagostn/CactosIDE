import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useExecFocus } from './stores/exec-focus-store';
import { resolveNotificationProject } from './lib/exec-nav';
import { agentDisplayName } from './lib/agent-meta';
import { activeTenant, listTenants, setActiveTenant, type NotificationEntry } from './lib/tenancy';
import { relaunch } from '@tauri-apps/plugin-process';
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
  type Project,
  type Workspace,
} from '@cactos-ide/shared-types';
import { CanvasWorkspace } from './components/canvas/CanvasWorkspace';
import { useCanvasCommands } from './components/canvas/canvas-commands-store';
import { ChatWorkspace } from './components/ChatWorkspace';
import { applySavedAppearance } from './components/settings/preferences';
import { EditorPane } from './components/EditorPane';
import { HomeView, type TemplatePreset } from './components/HomeView';
import { CanvasEmptyState } from './components/canvas/CanvasEmptyState';
import { askConfirm } from './components/shared/dialogs';
import { copyName, nextCanvasName } from './lib/canvas-names';
import { EmptyWorkspaceHome, type HomeAction } from './startup/home/EmptyWorkspaceHome';
import { usePendingSetup } from './startup/home/use-pending-setup';
import { StartupSplash } from './startup/StartupSplash';
import { useStartupStore } from './startup/startup-store';
import { bootMark } from './startup/boot-log';
import { AppShell } from './components/layout/AppShell';
import { CenterWorkspace } from './components/layout/CenterWorkspace';
import { Sidebar, type SidebarNavKind } from './components/layout/Sidebar';
import { WorkspaceTabBar } from './components/layout/WorkspaceTabBar';
import { SearchHubDialog } from './components/layout/SearchHubDialog';
import { AddProjectDialog } from './components/projects/AddProjectDialog';
import {
  CreateWorktreeDialog,
  type WorktreeCreated,
} from './components/projects/CreateWorktreeDialog';
import { RightPanelShell } from './components/right-panel/RightPanelShell';
import { RightPanelTabs } from './components/right-panel/RightPanelTabs';
import type { PathChange } from './components/right-panel/FileExplorer';
import { StatusBar } from './components/status-bar/StatusBar';
import { GlobalTerminalLauncher } from './components/global-terminal/GlobalTerminalLauncher';
import { GlobalTerminalWindow } from './components/global-terminal/GlobalTerminalWindow';
import { AgentsPanel } from './components/AgentsPanel';
import { BrowserPane } from './components/BrowserPane';
import { DebugPanel } from './components/DebugPanel';
import { ExecutionLogPane } from './components/ExecutionLogPane';
import { LogsPane } from './components/LogsPane';
import { NotesPane } from './components/NotesPane';
import { useRestoreTerminals } from './components/terminal/use-restore-terminals';
import { TaskHubPane } from './components/TaskHubPane';
import { WorkflowPanel } from './components/WorkflowPanel';
import { CanvasIcon } from './components/shared/CanvasIcon';
import { SETTINGS_CATEGORIES, type SettingsCategoryId } from './components/settings/catalog';
import { ConfirmDialog } from './components/shared/ConfirmDialog';
import { SettingsLoadBoundary } from './components/settings/SettingsLoadBoundary';
import { SettingsPage } from './components/settings/SettingsPage';
import { IconButton } from './components/shared/IconButton';
import { Modal } from './components/shared/Modal';
import { UpdateDialog } from './components/UpdateDialog';
import {
  addExistingProject,
  archiveProject,
  selectDirectory,
  createWorkspace,
  renameWorkspace,
  deleteWorkspace,
  duplicateWorkspace,
  initializeRuntime,
  listProjects,
  listWorkspaces,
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
  importCliSession,
  type AgentProvider,
} from './lib/runtime';
import {
  checkForUpdatesWithRetry,
  startUpdateChecks,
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
import { type WorktreeItem } from './lib/workspace-options';
import { useIdeStore } from './stores/ide-store';
import { useLayoutStore } from './stores/layout-store';
import { useTenancyStore } from './stores/tenancy-store';
import { useGlobalTerminal } from './stores/global-terminal-store';
import { useRightPanelStore, type RightTab } from './stores/right-panel-store';
import { buildAgentTab } from './components/layout/agent-menu-model';
import { supportsChat } from './lib/agent-catalog';
import { resumeInTerminal } from './lib/terminal-resume';
import { SplitPane } from './components/chat/SplitPane';
import { SHOW_WORKSPACE_EVENT } from './lib/open-agent-tab';
import { useSplit } from './components/chat/use-split';
import { TerminalPane } from './components/terminal/TerminalPane';
import { hostSettings, isEnabled, readAgentSettings } from './lib/agent-settings';
import { desktopOs } from './lib/platform';
import {
  selectProjectTabs,
  useWorkspaceTabs,
  type ToolKind,
  type WorkspaceTab,
} from './stores/workspace-tabs-store';
import { PREFERENCES_STORAGE_KEY, readStoredPreferences } from './lib/preferences-storage';

type CanvasPreferences = { snapToGrid: boolean; minimap: boolean };
type ChatLaunchIntent = { provider: AgentProvider; prompt: string };
type ConfirmRequest = {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  dontAskAgainLabel?: string;
  onConfirm: (dontAskAgain: boolean) => void;
};

const TOOL_TITLES: Record<ToolKind, string> = {
  tasks: 'Tarefas',
  agents: 'Agentes',
  workflows: 'Workflows',
  debug: 'Depuração',
  browser: 'Navegador',
  notes: 'Notas',
  logs: 'Logs dos agentes',
  exec: 'Execução',
};

function getCanvasPreferences(): CanvasPreferences {
  try {
    const preferences = JSON.parse(readStoredPreferences() ?? '{}') as Partial<CanvasPreferences>;
    return { snapToGrid: preferences.snapToGrid ?? true, minimap: preferences.minimap ?? true };
  } catch {
    return { snapToGrid: true, minimap: true };
  }
}

const SETTINGS_SHORTCUT_CATEGORIES: Record<string, SettingsCategoryId> = {
  privacy: 'privacy',
  shortcuts: 'shortcuts',
  updates: 'updates',
  remote: 'remote',
  agents: 'agents',
};

export function App() {
  const [view, setView] = useState<'workspace' | 'settings'>('workspace');
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategoryId>('general');
  const [settingsLoadAttempt, setSettingsLoadAttempt] = useState(0);
  const [canvasCounts, setCanvasCounts] = useState({ nodes: 0, edges: 0 });
  const [commandOpen, setCommandOpen] = useState(false);
  const [addProjectMode, setAddProjectMode] = useState<
    'menu' | 'clone' | 'create' | 'remote-folder' | null
  >(null);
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
  const pendingNotificationRef = useRef<NotificationEntry | null>(null);

  const setProjects = useIdeStore((state) => state.setProjects);
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);
  const setActiveProject = useIdeStore((state) => state.setActiveProject);
  const activeWorkspace = useIdeStore((state) => state.activeWorkspace);
  const setActiveWorkspace = useIdeStore((state) => state.setActiveWorkspace);
  const { setRightOpen, toggleSidebar, toggleRight } = useLayoutStore();
  const tenantRevision = useTenancyStore((state) => state.revision);
  const rightTab = useRightPanelStore(
    (state) =>
      (activeWorkspace?.id ? state.activeByWorkspace[activeWorkspace.id] : undefined) ??
      state.fallback,
  );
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
      scopedTabs.filter((tab) => tab.kind === 'file' && tab.path).map((tab) => tab.path as string),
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

  const installUpdate = useCallback(
    async (acknowledged = false) => {
      if (!availableUpdate) return;
      // `acknowledged`: o usuário confirmou no diálogo que aceita encerrar o trabalho em andamento.
      const proceed = async () => (await inspectUpdateSafety()) || acknowledged;
      if (updateProgress?.phase === 'ready') {
        if (!(await proceed())) return;
        try {
          await relaunchInstalledUpdate();
        } catch (error) {
          setUpdateError(
            error instanceof Error
              ? error.message
              : 'Não foi possível reiniciar após a atualização.',
          );
        }
        return;
      }
      setUpdateError(null);
      if (!(await proceed())) return;
      try {
        await installAvailableUpdate(setUpdateProgress, {
          restart: !readUpdatePreferences().askBeforeRestart,
          beforeRestart: proceed,
        });
      } catch (error) {
        setUpdateProgress({ phase: 'failed', downloadedBytes: 0, contentLength: null });
        setUpdateError(
          error instanceof Error ? error.message : 'Não foi possível instalar a atualização.',
        );
      }
    },
    [availableUpdate, inspectUpdateSafety, updateProgress],
  );

  const retryUpdate = useCallback(() => {
    setUpdateError(null);
    if (updateProgress?.phase === 'ready') {
      void installUpdate();
      return;
    }
    setUpdateProgress(null);
    void installUpdate();
  }, [installUpdate, updateProgress]);

  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 7000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // O conteúdo do canvas é carregado pelo próprio CanvasWorkspace; aqui só marcamos o workspace ativo.
  const activateWorkspace = useCallback(
    async (workspace: Workspace) => {
      setActiveWorkspace(workspace);
    },
    [setActiveWorkspace],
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
      if (useIdeStore.getState().activeWorkspace?.id !== workspace.id)
        void activateWorkspace(workspace);
    },
    [activateWorkspace],
  );

  const createCanvasRef = useRef<((project: Project) => Promise<void>) | null>(null);
  const focusCanvas = useCallback(() => {
    const api = useWorkspaceTabs.getState();
    const { activeProject: project, activeWorkspace: workspace } = useIdeStore.getState();
    if (!project) return;
    const scoped = selectProjectTabs(api.tabs, project.id);
    const existing =
      scoped.find((tab) => tab.kind === 'canvas' && tab.workspaceId === workspace?.id) ??
      scoped.find((tab) => tab.kind === 'canvas');
    if (existing) return api.activate(existing.id);
    if (workspace) return openCanvasTab(workspace);
    // O usuário pediu um Canvas explicitamente: abre o primeiro existente do projeto ou cria um novo.
    const [first] = workspaceOptions;
    if (first) {
      setActiveWorkspace(first);
      openCanvasTab(first);
    } else {
      void createCanvasRef.current?.(project);
    }
  }, [openCanvasTab, setActiveWorkspace, workspaceOptions]);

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
      // Abrir um projeto NÃO cria nem abre canvas: só restaura o que o usuário já tinha aberto.
      const chosen = rememberedWorkspace ?? null;
      if (chosen) {
        await activateWorkspace(chosen);
      } else {
        setActiveWorkspace(null);
      }
    },
    [activateWorkspace, setActiveProject, setActiveWorkspace],
  );

  // Aba de canvas ativa define qual workspace (canvas) está carregado no ReactFlow.
  useEffect(() => {
    if (currentTab?.kind !== 'canvas' || !currentTab.workspaceId) return;
    if (currentTab.workspaceId === activeWorkspace?.id) return;
    const workspace = (workspacesByProject[currentTab.projectId ?? ''] ?? []).find(
      (item) => item.id === currentTab.workspaceId,
    );
    if (workspace) void activateWorkspace(workspace);
  }, [
    currentTab?.id,
    currentTab?.kind,
    currentTab?.workspaceId,
    currentTab?.projectId,
    activeWorkspace?.id,
    workspacesByProject,
    activateWorkspace,
  ]);

  const createCanvas = useCallback(
    async (project: Project) => {
      try {
        const existing = workspacesByProject[project.id] ?? [];
        const created = await createWorkspace(project.id, nextCanvasName(existing));
        setWorkspacesByProject((current) => ({
          ...current,
          [project.id]: [
            ...(current[project.id] ?? []).filter((item) => item.id !== created.id),
            created,
          ],
        }));
        setWorkspaceOptions((current) => [
          ...current.filter((item) => item.id !== created.id),
          created,
        ]);
        if (useIdeStore.getState().activeProject?.id !== project.id) setActiveProject(project);
        openCanvasTab(created);
      } catch (caught) {
        setNotice(runtimeErrorMessage(caught, 'Não foi possível criar o canvas.'));
      }
    },
    [openCanvasTab, setActiveProject, workspacesByProject],
  );

  createCanvasRef.current = createCanvas;

  const renameCanvas = useCallback(
    async (workspace: Workspace, name: string) => {
      const updated = await renameWorkspace(workspace.id, name);
      setWorkspacesByProject((current) => ({
        ...current,
        [updated.projectId]: (current[updated.projectId] ?? []).map((item) =>
          item.id === updated.id ? updated : item,
        ),
      }));
      setWorkspaceOptions((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      if (useIdeStore.getState().activeWorkspace?.id === updated.id) setActiveWorkspace(updated);
      const api = useWorkspaceTabs.getState();
      for (const tab of api.tabs)
        if (tab.kind === 'canvas' && tab.workspaceId === updated.id)
          api.patch(tab.id, { title: updated.name });
    },
    [setActiveWorkspace],
  );

  const duplicateCanvas = useCallback(
    async (workspace: Workspace, project: Project) => {
      try {
        const siblings = workspacesByProject[project.id] ?? [];
        const created = await duplicateWorkspace(workspace.id, copyName(workspace.name, siblings));
        setWorkspacesByProject((current) => ({
          ...current,
          [project.id]: [...(current[project.id] ?? []), created],
        }));
        setWorkspaceOptions((current) => [...current, created]);
        if (useIdeStore.getState().activeProject?.id !== project.id) setActiveProject(project);
        openCanvasTab(created);
      } catch (caught) {
        setNotice(runtimeErrorMessage(caught, 'Não foi possível duplicar o canvas.'));
      }
    },
    [openCanvasTab, setActiveProject, workspacesByProject],
  );

  const deleteCanvas = useCallback(
    async (workspace: Workspace, project: Project) => {
      const api = useWorkspaceTabs.getState();
      const bound = api.tabs.filter(
        (tab) => tab.kind !== 'canvas' && tab.workspaceId === workspace.id,
      );
      const liveTerminals = bound.filter((tab) => tab.kind === 'terminal' && tab.live).length;
      const dirty = api.tabs.filter(
        (tab) => tab.kind === 'file' && tab.dirty && tab.workspaceId === workspace.id,
      ).length;
      const warnings = [
        'Painéis, conexões, anotações e a disposição deste canvas serão excluídos. Isso não pode ser desfeito.',
        liveTerminals > 0
          ? `${liveTerminals} terminal(is) ativo(s) abertos como aba continuam rodando; feche-os separadamente se quiser encerrá-los.`
          : '',
        dirty > 0
          ? `${dirty} arquivo(s) com alterações não salvas continuam abertos e não serão afetados.`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');
      let confirmDelete = true;
      try { confirmDelete = (JSON.parse(readStoredPreferences() ?? '{}') as { confirmDeleteWorkspace?: boolean }).confirmDeleteWorkspace !== false; } catch { /* manter confirmação segura */ }
      if (confirmDelete) {
        const accepted = await askConfirm({
          title: `Excluir o canvas “${workspace.name}”?`,
          description: warnings,
          confirmLabel: 'Excluir canvas',
          destructive: true,
        });
        if (!accepted) return;
      }
      try {
        await deleteWorkspace(workspace.id);
        for (const tab of api.tabs)
          if (tab.kind === 'canvas' && tab.workspaceId === workspace.id) api.close(tab.id);
        setWorkspacesByProject((current) => ({
          ...current,
          [project.id]: (current[project.id] ?? []).filter((item) => item.id !== workspace.id),
        }));
        setWorkspaceOptions((current) => current.filter((item) => item.id !== workspace.id));
        if (useIdeStore.getState().activeWorkspace?.id === workspace.id) {
          setActiveWorkspace(null);
        }
      } catch (caught) {
        setNotice(runtimeErrorMessage(caught, 'Não foi possível excluir o canvas.'));
      }
    },
    [setActiveWorkspace],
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
        title:
          options.title ?? (options.cwd ? basename(options.cwd) : (project?.name ?? 'Terminal')),
        cwd: options.cwd ?? null,
        sshConnectionId: options.sshConnectionId ?? null,
        sessionId: null,
      });
    },
    [],
  );

  const openChatTab = useCallback(
    (options: { cwd?: string; intent?: ChatLaunchIntent; sessionId?: string } = {}) => {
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
        // null = conversa nova em branco; string = abre essa conversa do histórico.
        sessionId: options.sessionId ?? null,
      });
      const intent = options.intent;
      if (intent) setChatIntents((current) => ({ ...current, [id]: intent }));
    },
    [],
  );

  const openHomeTab = useCallback(() => {
    useWorkspaceTabs
      .getState()
      .open({ kind: 'home', projectId: null, workspaceId: null, title: 'Início' });
  }, []);

  const handleOpenKind = useCallback(
    (kind: SidebarNavKind) => {
      if (kind === 'home') return openHomeTab();
      if (kind === 'canvas') return focusCanvas();
      const api = useWorkspaceTabs.getState();
      const existing = selectProjectTabs(
        api.tabs,
        useIdeStore.getState().activeProject?.id ?? null,
      ).filter((tab) => tab.kind === kind);
      if (existing.length > 0) api.activate(existing[existing.length - 1].id);
      else if (kind === 'terminal') openTerminalTab();
      else openChatTab();
    },
    [focusCanvas, openChatTab, openHomeTab, openTerminalTab],
  );

  /** Aba de agente CLI: PTY próprio no projeto ativo, iniciado só por este clique explícito. */
  const openAgentTab = useCallback(
    (agent: { id: string; name: string; path: string }, mode: 'terminal' | 'chat' = 'terminal', cwd?: string) => {
      if (mode === 'chat') {
        if (!supportsChat(agent.id)) {
          setNotice(`${agent.name} pode ser iniciado no Terminal, mas ainda não oferece integração com o Chat.`);
          return;
        }
        openChatTab({ intent: { provider: agent.id as AgentProvider, prompt: '' } });
        return;
      }
      const { activeProject: project, activeWorkspace: workspace } = useIdeStore.getState();
      const host = hostSettings(readAgentSettings(), 'local');
      if (!isEnabled(host, agent.id)) {
        setNotice(`${agent.name} está desativado em Configurações → Agentes.`);
        return;
      }
      const input = buildAgentTab(
        project,
        workspace,
        agent,
        useWorkspaceTabs.getState().tabs,
        host,
        desktopOs === 'windows' ? 'powershell' : 'posix',
      );
      if (!input) {
        setNotice('Abra um projeto local para iniciar um agente em uma nova aba.');
        return;
      }
      useWorkspaceTabs.getState().open(cwd ? { ...input, cwd } : input);
    },
    [openChatTab],
  );

  /** Reabre a conversa do Chat na CLI interativa, na mesma pasta. */
  const continueInTerminal = useCallback(async (stale: AgentSessionRecord, executable: string) => {
    // O id da conversa na CLI chega depois que a sessão começa: lê o registro atual antes de retomar.
    const session = (await listAgentSessions(stale.projectPath).catch(() => [])).find((item) => item.id === stale.id) ?? stale;
    const { activeProject: project, activeWorkspace: workspace } = useIdeStore.getState();
    const host = hostSettings(readAgentSettings(), 'local');
    const name = agentDisplayName(session.agentId);
    const input = buildAgentTab(project, workspace, { id: session.agentId, name, path: executable }, useWorkspaceTabs.getState().tabs, host, desktopOs === 'windows' ? 'powershell' : 'posix');
    if (!input) {
      setNotice(`Não foi possível continuar no terminal: ${name} precisa estar ativado e o projeto precisa ser local.`);
      return;
    }
    const resume = resumeInTerminal(session.agentId, input.agentArgs ?? [], session.externalSessionId);
    useWorkspaceTabs.getState().open({ ...input, chatSessionId: session.id, agentArgs: resume.args, cwd: project && session.cwd !== project.path ? session.cwd : null });
    if (!resume.exact) setNotice(`${name} retoma no terminal a conversa mais recente desta pasta.`);
  }, []);

  /** Abre no Chat a conversa que está no terminal do agente. */
  const continueInChat = useCallback(async (tab: WorkspaceTab) => {
    const { activeProject: project } = useIdeStore.getState();
    if (!project || !tab.agentId) return;
    try {
      const sessionId = tab.chatSessionId ?? (await importCliSession(project.path, tab.cwd ?? project.path, tab.agentId)).id;
      openChatTab({ cwd: tab.cwd ?? undefined, sessionId, intent: { provider: tab.agentId as AgentProvider, prompt: '' } });
    } catch (caught) {
      setNotice(runtimeErrorMessage(caught, 'Não foi possível continuar no chat.'));
    }
  }, [openChatTab]);

  const handleNewInstance = useCallback(
    (kind: Exclude<SidebarNavKind, 'home'>) => {
      if (kind === 'terminal') openTerminalTab();
      else if (kind === 'chat') openChatTab();
      else if (useIdeStore.getState().activeProject)
        void createCanvas(useIdeStore.getState().activeProject!);
      else setNotice('Adicione ou selecione um projeto para criar um canvas.');
    },
    [createCanvas, openChatTab, openTerminalTab],
  );

  const closeTabNow = useCallback(async (tab: WorkspaceTab, skipConfirmation = false) => {
    if (tab.kind === 'terminal' && tab.sessionId && tab.live) {
      try {
        await terminateTerminal(tab.sessionId);
      } catch (caught) {
        setNotice(
          runtimeErrorMessage(caught, 'Não foi possível parar o agente. A aba permanece aberta.'),
        );
        return;
      }
    }
    if (skipConfirmation) {
      try {
        const stored = JSON.parse(readStoredPreferences() ?? '{}') as Record<string, unknown>;
        localStorage.setItem(
          PREFERENCES_STORAGE_KEY,
          JSON.stringify({ ...stored, confirmCloseRunningTerminal: false }),
        );
      } catch {
        /* Preferências indisponíveis: a aba ainda pode ser fechada. */
      }
    }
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
          onConfirm: () => {
            void closeTabNow(tab);
          },
        });
        return;
      }
      if (tab.kind === 'terminal' && tab.live && readTerminalPreferences().confirmCloseRunning) {
        const agent = Boolean(tab.agentId);
        setConfirmRequest({
          title: agent ? 'Parar este agente?' : 'Encerrar o terminal?',
          description: agent
            ? 'Fechar este terminal vai parar o trabalho atual do agente.\n\nEste terminal não vai retomar automaticamente. Cancele e coloque o espaço de trabalho em suspensão para retomá-lo depois.\n\nCactos IDE workspaces e orquestração'
            : 'A sessão está ativa. Fechar a aba encerra o shell e qualquer comando em execução nele.',
          confirmLabel: agent ? 'Parar Agente' : 'Encerrar e fechar',
          destructive: true,
          dontAskAgainLabel: 'Não perguntar novamente para terminais em execução',
          onConfirm: (dontAskAgain) => {
            void closeTabNow(tab, dontAskAgain);
          },
        });
        return;
      }
      void closeTabNow(tab);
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
      const api = useWorkspaceTabs.getState();
      let previewEnabled = false;
      try { previewEnabled = (JSON.parse(readStoredPreferences() ?? '{}') as { previewTabs?: boolean }).previewTabs !== false; } catch { /* padrão ligado */ }
      const preview = previewEnabled && original === null
        ? api.tabs.find((tab) => tab.kind === 'file' && tab.preview && !tab.dirty && tab.projectId === project.id && tab.workspaceId === (workspace?.id ?? null))
        : undefined;
      const alreadyOpen = api.tabs.find((tab) => tab.kind === 'file' && tab.path === filePath && tab.projectId === project.id);
      if (preview && preview.path !== filePath) {
        api.patch(preview.id, { path: filePath, title: basename(filePath), preview: true, dirty: false });
        api.activate(preview.id);
      } else {
        const id = api.open({
          kind: 'file', projectId: project.id, workspaceId: workspace?.id ?? null,
          title: basename(filePath), path: filePath,
          ...(previewEnabled && original === null ? { preview: true } : {}),
        });
        if (previewEnabled && original === null && !alreadyOpen) api.patch(id, { preview: true });
      }
      setDiffOriginal(original);
      if (line && Number.isFinite(line) && line > 0)
        setEditorReveal((current) => ({ ...current, [filePath]: Math.floor(line) }));
    },
    [],
  );

  const patchTab = useCallback<
    (id: string, patch: Partial<Omit<WorkspaceTab, 'id' | 'kind'>>) => void
  >((id, patch) => useWorkspaceTabs.getState().patch(id, patch), []);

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

  const showNotificationTarget = useCallback(
    (entry: NotificationEntry) => {
      setView('workspace');
      if (entry.taskId) {
        useExecFocus.getState().focus(entry.taskId);
        openTool('tasks');
      } else if (entry.sessionId) {
        const terminal = useWorkspaceTabs
          .getState()
          .tabs.find((tab) => tab.kind === 'terminal' && tab.sessionId === entry.sessionId);
        if (terminal) useWorkspaceTabs.getState().activate(terminal.id);
        else if (entry.sourceKey.startsWith('terminal-')) openTool('logs');
        else openChatTab({ sessionId: entry.sessionId });
      }
    },
    [openTool, openChatTab],
  );

  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void listen<NotificationEntry>('notification-open', (event) => {
      // O projeto pode pertencer a outro Workspace; a lista atual contém somente o tenant ativo.
      // A hidratação disparada por `bump` abre o destino depois que a nova lista estiver pronta.
      pendingNotificationRef.current = event.payload;
      void (async () => {
        const current = useTenancyStore.getState().active ?? (await activeTenant());
        if (current.id !== event.payload.tenantId) {
          const next = await setActiveTenant(event.payload.tenantId);
          useTenancyStore.getState().set(next, await listTenants());
        }
        useTenancyStore.getState().bump();
      })().catch((caught) => {
        if (pendingNotificationRef.current?.id === event.payload.id)
          pendingNotificationRef.current = null;
        setNotice(runtimeErrorMessage(caught, 'Não foi possível abrir a notificação.'));
      });
    }).then((unlisten) => {
      if (disposed) unlisten();
      else cleanup = unlisten;
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  const handlePathChange = useCallback((change: PathChange) => {
    const api = useWorkspaceTabs.getState();
    const affected = api.tabs.filter(
      (tab) =>
        tab.kind === 'file' &&
        tab.path &&
        (tab.path === change.from || tab.path.startsWith(`${change.from}/`)),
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
    const dirty = useWorkspaceTabs
      .getState()
      .tabs.find(
        (tab) =>
          tab.kind === 'file' &&
          tab.dirty &&
          tab.path &&
          (tab.path === path || tab.path.startsWith(`${path}/`)),
      );
    return dirty ? `Salve ou feche “${dirty.path}” antes de alterar este caminho.` : null;
  }, []);

  /** Ação "Abrir" da barra contextual de um painel do Canvas: leva à ferramenta equivalente da IDE. */
  const openCanvasTool = useCallback(
    (kind: string) => {
      if (kind === 'project') showRightTab('files');
      else if (kind === 'git') showRightTab('git');
      else if (kind === 'terminal') openTerminalTab();
      else if (kind === 'tasks') openTool('tasks');
    },
    [openTerminalTab, openTool, showRightTab],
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
    setSettingsCategory(
      SETTINGS_CATEGORIES.find((item) => item.id === section)?.id ??
        SETTINGS_SHORTCUT_CATEGORIES[section ?? ''] ??
        'general',
    );
    setView('settings');
  }, []);

  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void listen<'settings' | 'updates'>('background-menu-action', (event) => {
      openSettings(event.payload === 'updates' ? 'updates' : 'general');
    }).then((unlisten) => {
      if (disposed) unlisten();
      else cleanup = unlisten;
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [openSettings]);

  const retrySettingsLoad = useCallback(() => {
    setSettingsLoadAttempt((attempt) => attempt + 1);
  }, []);

  const restartApp = useCallback(() => {
    const doRestart = () =>
      void relaunch().catch((caught) =>
        setNotice(runtimeErrorMessage(caught, 'Não foi possível reiniciar o app.')),
      );
    if (!isTauriRuntime) return setNotice('Reiniciar o app só está disponível na janela desktop.');
    if (dirtyFileCount > 0 || liveTerminalCount > 0) {
      setConfirmRequest({
        title: 'Reiniciar a Cactos IDE?',
        description:
          `${dirtyFileCount > 0 ? `${dirtyFileCount} arquivo(s) com alterações não salvas serão descartados. ` : ''}${liveTerminalCount > 0 ? `${liveTerminalCount} terminal(is) ativo(s) serão encerrados.` : ''}`.trim(),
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
      setProjects([
        ...useIdeStore.getState().projects.filter((item) => item.id !== project.id),
        project,
      ]);
      await activateProject(project);
      setGitRefreshToken((token) => token + 1);
    },
    [activateProject, setProjects],
  );

  const handleWorktreeCreated = useCallback(
    async ({ project, worktree, openTerminal, agent }: WorktreeCreated) => {
      setGitRefreshToken((token) => token + 1);
      if (useIdeStore.getState().activeProject?.id !== project.id) await activateProject(project);
      if (openTerminal) openTerminalTab({ cwd: worktree.path });
      if (agent) {
        if (agent.id === 'codex' || agent.id === 'claude')
          openChatTab({ cwd: worktree.path, intent: { provider: agent.id, prompt: '' } });
        else openAgentTab(agent, 'terminal', worktree.path);
      }
    },
    [activateProject, openAgentTab, openChatTab, openTerminalTab],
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
    // Primeira verificação 1,5 s depois de abrir e depois a cada 6 h; nunca simultâneas e sem consultar com a janela oculta.
    const stop = startUpdateChecks({
      enabled: () => readUpdatePreferences().autoCheck,
      run: async () => {
        const preferences = readUpdatePreferences();
        const result = await checkForUpdatesWithRetry();
        if (cancelled || !result.available || !result.version || !preferences.notify) return;
        const safety = await getUpdateSafety().catch(() => null);
        if (cancelled) return;
        setAvailableUpdate((current) => (current?.version === result.version ? current : result));
        setUpdateSafety(safety);
      },
    });
    return () => {
      cancelled = true;
      stop();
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
            {
              kind: 'file',
              projectId: hydratedProjectId,
              workspaceId: hydratedWorkspaceId,
              title: basename(path),
              path,
            },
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
      const provider = detail.provider === 'anthropic' ? 'claude' : 'codex';
      openChatTab({ intent: { provider, prompt: detail.prompt } });
    };
    window.addEventListener('cactos-ide:open-agent-chat', openAgentChat);
    return () => window.removeEventListener('cactos-ide:open-agent-chat', openAgentChat);
  }, [openChatTab]);

  useEffect(() => {
    const addExternalTask = (event: Event) => {
      const parsed = externalTaskSchema.safeParse((event as CustomEvent<unknown>).detail);
      if (!parsed.success) return;
      useCanvasCommands.getState().push({ type: 'external-task', task: parsed.data });
      focusCanvas();
    };
    window.addEventListener('cactos-ide:add-external-task', addExternalTask);
    return () => window.removeEventListener('cactos-ide:add-external-task', addExternalTask);
  }, [focusCanvas]);

  const handleApplyTemplate = useCallback(
    (template: TemplatePreset) => {
      useCanvasCommands.getState().push({ type: 'template', preset: template });
      focusCanvas();
    },
    [focusCanvas],
  );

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
      const loadedTenantId = (await activeTenant()).id;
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
      const pending = pendingNotificationRef.current;
      const destination = pending
        ? resolveNotificationProject(pending, loadedTenantId, list)
        : null;
      if (pending && destination && destination.state !== 'wait') {
        pendingNotificationRef.current = null;
        if (destination.state === 'missing') {
          setNotice('O projeto desta notificação não está disponível neste Workspace.');
          return;
        }
        await activateProject(destination.project);
        if (!cancelled) showNotificationTarget(pending);
        return;
      }
      // Sem "reabrir o projeto mais recente", o app inicia na Home limpa (os projetos seguem como recentes).
      const defaultProj = useStartupStore.getState().onboarding.choices.restoreLastProject
        ? list[0]
        : undefined;
      setActiveProject(defaultProj ?? null);
      if (!defaultProj) {
        setWorkspaceOptions([]);
        setActiveWorkspace(null);
        return;
      }
      const available = loadedWorkspacesByProject[defaultProj.id] ?? [];
      setWorkspaceOptions(available);
      const api = useWorkspaceTabs.getState();
      const remembered = api.tabs.find((tab) => tab.id === api.activeByProject[defaultProj.id]);
      // Só restaura um canvas que estava aberto; nunca cria nem abre um por conta própria.
      const chosen =
        (remembered?.kind === 'canvas' &&
          available.find((item) => item.id === remembered.workspaceId)) ||
        null;
      if (!chosen) {
        setActiveWorkspace(null);
        return;
      }
      await activateWorkspace(chosen);
    })()
      .catch((caught: unknown) => {
        if (!cancelled)
          setNotice(runtimeErrorMessage(caught, 'Não foi possível carregar os projetos.'));
      })
      .finally(() => {
        if (cancelled) return;
        setBooted(true);
        bootMark('startup-ready');
      });
    return () => {
      cancelled = true;
    };
  }, [
    activateWorkspace,
    activateProject,
    setActiveProject,
    setActiveWorkspace,
    setProjects,
    showNotificationTarget,
    tenantRevision,
  ]);

  useEffect(() => {
    const show = () => setView('workspace');
    window.addEventListener(SHOW_WORKSPACE_EVENT, show);
    return () => window.removeEventListener(SHOW_WORKSPACE_EVENT, show);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveShortcut(event);
      if (!action) return;
      if (view === 'settings' && action !== 'open-settings' && action !== 'reload-app') return;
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
        case 'reload-app':
          event.preventDefault();
          window.location.reload();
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
          showRightTab(
            action === 'right-files' ? 'files' : action === 'right-git' ? 'git' : 'processes',
          );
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
  }, [
    currentTab,
    openTerminalTab,
    requestCloseTab,
    scopedTabs,
    selectTab,
    showRightTab,
    toggleGlobalTerminal,
    toggleRight,
    toggleSidebar,
    view,
  ]);

  useRestoreTerminals(activeProject, activeWorkspace);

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
          {tab.tool === 'tasks' && (
            <TaskHubPane project={toolProject} workspace={activeWorkspace} />
          )}
          {tab.tool === 'agents' && <AgentsPanel project={toolProject} />}
          {tab.tool === 'workflows' && (
            <WorkflowPanel project={toolProject} workspace={activeWorkspace} />
          )}
          {tab.tool === 'browser' && <BrowserPane project={toolProject} />}
          {tab.tool === 'notes' && <NotesPane project={toolProject} />}
          {tab.tool === 'logs' && <LogsPane project={toolProject} />}
          {tab.tool === 'exec' && (
            <ExecutionLogPane project={toolProject} taskId={tab.taskId ?? null} />
          )}
          {tab.tool === 'debug' && (
            <DebugPanel
              project={toolProject}
              activeFile={activeFile}
              onOpenFile={(filePath, line) => openEditorFile(filePath, null, line)}
            />
          )}
        </div>
      );
    }
    if (tab.kind === 'terminal')
      return (
        <TerminalPane
          tab={tab}
          project={projectOf(tab)}
          workspace={activeWorkspace}
          onPatch={patchTab}
          onNewChat={() => openChatTab({ cwd: tab.cwd ?? undefined, intent: { provider: tab.agentId as AgentProvider, prompt: '' } })}
          onContinueInChat={() => void continueInChat(tab)}
          onOpenAgentSettings={() => openSettings('agents')}
        />
      );
    if (tab.kind === 'chat')
      return (
        <ChatTab
          tab={tab}
          project={projectOf(tab)}
          workspace={activeWorkspace}
          intent={chatIntents[tab.id]}
          onOpenAgentSettings={() => openSettings('agents')}
          onContinueInTerminal={continueInTerminal}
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
            const target = useWorkspaceTabs
              .getState()
              .tabs.find((item) => item.kind === 'file' && item.path === path);
            if (target) selectTab(target.id);
          }}
          onCloseFile={(path) => {
            const target = useWorkspaceTabs
              .getState()
              .tabs.find((item) => item.kind === 'file' && item.path === path);
            if (target) requestCloseTab(target.id);
          }}
          onDirtyChange={(dirty) => patchTab(tab.id, { dirty, ...(dirty ? { preview: false } : {}) })}
          onExitDiff={() => setDiffOriginal(null)}
        />
      );
    }
    return (
      <CanvasWorkspace
        project={activeProject}
        workspace={activeWorkspace}
        snapToGrid={canvasPreferences.snapToGrid}
        minimap={canvasPreferences.minimap}
        onOpenTool={openCanvasTool}
        onOpenFile={(path, line) => openEditorFile(path, null, line)}
        onOpenDiff={(path, original) => openEditorFile(path, original)}
        onOpenAgentSettings={() => openSettings('agents')}
        onCountsChange={(nodes, edges) =>
          setCanvasCounts((current) =>
            current.nodes === nodes && current.edges === edges ? current : { nodes, edges },
          )
        }
        onNotice={setNotice}
      />
    );
  };

  const commands: Array<{
    id: string;
    label: string;
    icon: LucideIcon | typeof CanvasIcon;
    run: () => void;
  }> = [
    { id: 'home', label: 'Ir para Início e templates', icon: LayoutGrid, run: openHomeTab },
    {
      id: 'close-project',
      label: 'Fechar projeto e voltar à Home',
      icon: LayoutGrid,
      run: () => closeProject(),
    },
    { id: 'canvas', label: 'Abrir Canvas', icon: CanvasIcon, run: () => handleOpenKind('canvas') },
    { id: 'terminal', label: 'Novo terminal', icon: SquareTerminal, run: () => openTerminalTab() },
    { id: 'chat', label: 'Novo chat', icon: Users, run: () => openChatTab() },
    { id: 'agents', label: 'Configurar agentes', icon: Users, run: () => openSettings('agents') },
    {
      id: 'tasks',
      label: 'Abrir Tarefas (Task Hub)',
      icon: ListTodo,
      run: () => openTool('tasks'),
    },
    { id: 'workflows', label: 'Abrir Workflows', icon: Workflow, run: () => openTool('workflows') },
    { id: 'debug', label: 'Abrir depuração (DAP)', icon: Bug, run: () => openTool('debug') },
    {
      id: 'browser',
      label: 'Abrir navegador integrado',
      icon: Search,
      run: () => openTool('browser'),
    },
    {
      id: 'notes',
      label: 'Abrir notas e contexto compartilhado',
      icon: Search,
      run: () => openTool('notes'),
    },
    { id: 'logs', label: 'Abrir logs dos agentes', icon: Search, run: () => openTool('logs') },
    {
      id: 'right-files',
      label: 'Painel direito: Arquivos',
      icon: FolderTree,
      run: () => showRightTab('files'),
    },
    {
      id: 'right-git',
      label: 'Painel direito: Git',
      icon: GitBranch,
      run: () => showRightTab('git'),
    },
    {
      id: 'right-processes',
      label: 'Painel direito: Processos e portas',
      icon: Activity,
      run: () => showRightTab('processes'),
    },
    {
      id: 'global-terminal',
      label: 'Terminal global',
      icon: SquareTerminal,
      run: toggleGlobalTerminal,
    },
    {
      id: 'worktree',
      label: 'Criar worktree…',
      icon: GitBranch,
      run: () => setWorktreeDialog({ projectId: activeProject?.id ?? null }),
    },
    {
      id: 'project',
      label: 'Adicionar projeto…',
      icon: Plus,
      run: () => setAddProjectMode('menu'),
    },
    {
      id: 'run',
      label: 'Executar processo no projeto…',
      icon: Play,
      run: () => setRunDialogOpen(true),
    },
    {
      id: 'settings',
      label: 'Abrir configurações',
      icon: SlidersHorizontal,
      run: () => openSettings(),
    },
  ];
  // Fechar projeto só o oculta: abas, terminais e arquivos continuam vivos e voltam ao reabrir (nada é destruído).
  function closeProject() {
    setActiveProject(null);
    setActiveWorkspace(null);
    setWorkspaceOptions([]);
    setView('workspace');
  }

  async function removeProject(project: Project) {
    const accepted = await askConfirm({
      title: `Remover “${project.name}” da Cactos IDE?`,
      description: 'A pasta e os arquivos no disco serão preservados. Os canvases e demais dados do projeto também serão mantidos e reaparecerão ao adicionar a pasta novamente.',
      confirmLabel: 'Remover projeto',
      destructive: true,
    });
    if (!accepted) return;
    try {
      await archiveProject(project.id);
      setProjects(useIdeStore.getState().projects.filter((item) => item.id !== project.id));
      if (useIdeStore.getState().activeProject?.id === project.id) closeProject();
      setNotice(`“${project.name}” foi removido da lista. A pasta continua no disco.`);
    } catch (error) {
      setNotice(runtimeErrorMessage(error, 'Não foi possível remover o projeto.'));
    }
  }

  const showEmptyHome = booted && activeProject === null;

  const runHomeAction = async (action: HomeAction) => {
    setHomeError(null);
    if (action === 'clone') return setAddProjectMode('clone');
    if (action === 'create') return setAddProjectMode('create');
    if (action === 'ssh') {
      const hosts = await listSshConnections().catch(() => []);
      if (hosts.length === 0) {
        setHomeError(
          'Nenhum host SSH cadastrado. Cadastre um host em Configurações → Remote SSH e hosts; nenhuma conexão é aberta sem sua ação.',
        );
        return;
      }
      return setAddProjectMode('remote-folder');
    }
    if (!isTauriRuntime)
      return setHomeError('Selecionar pastas exige a janela desktop da Cactos IDE.');
    setHomeBusy('open');
    try {
      const selected = await selectDirectory('Escolher a pasta do projeto');
      if (selected)
        await handleProjectAdded(await addExistingProject(selected, basename(selected)));
    } catch (caught) {
      setHomeError(
        runtimeErrorMessage(
          caught,
          'Não foi possível abrir a pasta (verifique se ela existe e se há permissão de acesso).',
        ),
      );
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
      setHomeError(
        runtimeErrorMessage(
          caught,
          `Não foi possível reabrir ${project.name}. A pasta pode ter sido movida ou o host SSH estar desconectado.`,
        ),
      );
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
              onRenameCanvas={renameCanvas}
              onDuplicateCanvas={(workspace, project) => void duplicateCanvas(workspace, project)}
              onDeleteCanvas={(workspace, project) => void deleteCanvas(workspace, project)}
              onAddProject={() => setAddProjectMode('menu')}
              onCreateWorktree={(project) => setWorktreeDialog({ projectId: project.id })}
              onOpenWorktreeTerminal={(project, path) => {
                if (activeProject?.id !== project.id) setActiveProject(project);
                openTerminalTab({ cwd: path });
              }}
              onOpenWorktreeAsProject={(project, item) => void openWorktreeAsProject(project, item)}
              onOpenAgents={() => openSettings('agents')}
              onOpenAgentSession={(project, cwd, sessionId) => {
                void (async () => {
                  if (useIdeStore.getState().activeProject?.id !== project.id)
                    await activateProject(project);
                  const existing = useWorkspaceTabs
                    .getState()
                    .tabs.find(
                      (tab) =>
                        tab.kind === 'chat' &&
                        tab.projectId === project.id &&
                        tab.sessionId === sessionId,
                    );
                  if (existing) useWorkspaceTabs.getState().activate(existing.id);
                  else openChatTab({ cwd, sessionId });
                  setView('workspace');
                })().catch((caught) =>
                  setNotice(
                    runtimeErrorMessage(caught, 'Não foi possível abrir a conversa do agente.'),
                  ),
                );
              }}
              onOpenCliAgentTab={(tabId) => {
                void (async () => {
                  const tab = useWorkspaceTabs.getState().tabs.find((item) => item.id === tabId);
                  const project = projects.find((item) => item.id === tab?.projectId);
                  if (!tab || !project) return;
                  if (useIdeStore.getState().activeProject?.id !== project.id)
                    await activateProject(project);
                  useWorkspaceTabs.getState().activate(tabId);
                  setView('workspace');
                })().catch((caught) =>
                  setNotice(
                    runtimeErrorMessage(caught, 'Não foi possível abrir a aba do agente CLI.'),
                  ),
                );
              }}
              onRemoveProject={removeProject}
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
                onReorder={(from, to, placement) =>
                  useWorkspaceTabs.getState().move(from, to, placement)
                }
                onCreate={handleNewInstance}
                onCreateAgent={openAgentTab}
                onManageAgents={() => openSettings('agents')}
                remote={Boolean(activeProject?.path.startsWith('ssh://'))}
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
              empty={<CanvasEmptyState />}
            />
          }
          rightTitlebar={<RightPanelTabs active={rightTab} onChange={showRightTab} />}
          right={
            <RightPanelShell
              project={activeProject}
              projects={projects}
              activeTab={rightTab}
              agentSessions={agentSessions}
              onOpenAgents={() => openSettings('agents')}
              onOpenFile={(filePath, line) => openEditorFile(filePath, null, line)}
              onOpenDiff={(filePath, original) => openEditorFile(filePath, original)}
              onPathChange={handlePathChange}
              guardPath={guardPath}
            />
          }
          footer={
            <StatusBar
              project={activeProject}
              terminalCount={terminalCount}
              nodeCount={canvasCounts.nodes}
              edgeCount={canvasCounts.edges}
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
          <SettingsPage
            projectPath={activeProject?.path ?? null}
            dirtyFileCount={dirtyFileCount}
            initialCategory={settingsCategory}
            onBack={() => setView('workspace')}
            onOpenTaskHub={() => {
              setView('workspace');
              openTool('tasks');
            }}
            onOpenAgent={(agent) => {
              setView('workspace');
              openAgentTab(agent);
            }}
            onRunAgentLogin={(agent) => {
              const { activeProject: project, activeWorkspace: workspace } = useIdeStore.getState();
              if (!project || project.path.startsWith('ssh://')) {
                setNotice('Abra um projeto local para autenticar o agente em um terminal.');
                return;
              }
              setView('workspace');
              // Login interativo pelo PTY (fluxo oficial da CLI, que abre o navegador quando precisa).
              useWorkspaceTabs
                .getState()
                .open({
                  kind: 'terminal',
                  projectId: project.id,
                  workspaceId: workspace?.id ?? null,
                  title: `Login · ${agent.name}`,
                  cwd: null,
                  sshConnectionId: null,
                  sessionId: null,
                  agentId: agent.id,
                  agentExecutable: agent.path,
                  agentArgs: [...agent.args],
                  launch: true,
                });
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
        </SettingsLoadBoundary>
      )}

      <SearchHubDialog
        open={commandOpen}
        onOpenChange={setCommandOpen}
        projects={projects}
        tabs={tabs}
        activeTabId={activeTabId}
        actions={commands}
        settings={SETTINGS_CATEGORIES}
        onSelectChat={(project, sessionId) => {
          void (async () => {
            if (useIdeStore.getState().activeProject?.id !== project.id)
              await activateProject(project);
            const existing = useWorkspaceTabs
              .getState()
              .tabs.find(
                (tab) =>
                  tab.kind === 'chat' &&
                  tab.projectId === project.id &&
                  tab.sessionId === sessionId,
              );
            if (existing) useWorkspaceTabs.getState().activate(existing.id);
            else openChatTab({ sessionId });
            setView('workspace');
          })();
        }}
        onSelectTerminal={(tab) => {
          void (async () => {
            const project = projects.find((item) => item.id === tab.projectId);
            if (project && useIdeStore.getState().activeProject?.id !== project.id)
              await activateProject(project);
            useWorkspaceTabs.getState().activate(tab.id);
            setView('workspace');
          })();
        }}
        onSelectProject={(project) => {
          void handleProjectAdded(project);
          setView('workspace');
        }}
        onSelectWorktree={(project, worktree) => {
          void openWorktreeAsProject(project, {
            key: `${project.id}:${worktree.path}`,
            projectId: project.id,
            path: worktree.path,
            branch: worktree.branch?.replace(/^refs\/heads\//, '') ?? null,
            primary: false,
            detached: worktree.branch === null,
            hostId: 'local',
            status: 'none',
            recentAt: 0,
          });
          setView('workspace');
        }}
        onOpenSettings={openSettings}
      />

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
        dontAskAgainLabel={confirmRequest?.dontAskAgainLabel}
        onCancel={() => setConfirmRequest(null)}
        onConfirm={(dontAskAgain) => {
          const request = confirmRequest;
          setConfirmRequest(null);
          request?.onConfirm(dontAskAgain);
        }}
      />

      {availableUpdate && (
        <UpdateDialog
          update={availableUpdate}
          progress={updateProgress}
          safety={updateSafety}
          dirtyFileCount={dirtyFileCount}
          error={updateError}
          onInstall={(acknowledged) => void installUpdate(acknowledged)}
          onCheckSafety={() => void inspectUpdateSafety()}
          onLater={closeUpdateDialog}
          onRetry={retryUpdate}
        />
      )}

      <Modal
        open={runDialogOpen}
        onOpenChange={setRunDialogOpen}
        title="Executar processo"
        description="O comando roda no diretório do projeto, sem shell intermediário."
        width={480}
      >
        <form
          className="cx-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!activeProject || !runCommand.trim()) return;
            setRunError('');
            try {
              if (!isTauriRuntime)
                throw new Error('Execute processos pela janela desktop da Cactos IDE.');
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
            <input
              className="cx-input cx-mono"
              autoFocus
              value={runCommand}
              onChange={(event) => setRunCommand(event.target.value)}
              placeholder="pnpm dev"
              spellCheck={false}
            />
          </label>
          {runError && (
            <p role="alert" className="cx-form-error">
              {runError}
            </p>
          )}
          {!activeProject && <p className="cx-hint">Selecione um projeto antes de executar.</p>}
          {!isTauriRuntime && (
            <p className="cx-hint">Execução de processos exige a janela desktop.</p>
          )}
          <div className="cx-modal-footer">
            <button type="button" className="cx-button" onClick={() => setRunDialogOpen(false)}>
              Cancelar
            </button>
            <button
              type="submit"
              className="cx-button cx-button--primary"
              disabled={!isTauriRuntime || !activeProject || !runCommand.trim()}
            >
              Executar
            </button>
          </div>
        </form>
      </Modal>

      {notice && (
        <div className="cx-toast" role="alert">
          <span>{notice}</span>
          <button type="button" aria-label="Dispensar aviso" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}
    </>
  );
}

/** Abre outra aba de chat do mesmo projeto: em branco, ou com uma conversa do histórico. */
function openNewChat(from: WorkspaceTab, sessionId?: string) {
  const tabs = useWorkspaceTabs.getState();
  if (sessionId) {
    const existing = tabs.tabs.find(
      (item) =>
        item.kind === 'chat' && item.projectId === from.projectId && item.sessionId === sessionId,
    );
    if (existing) return tabs.activate(existing.id);
  }
  tabs.open({
    kind: 'chat',
    projectId: from.projectId,
    workspaceId: from.workspaceId,
    title: from.title,
    cwd: from.cwd ?? null,
    sessionId: sessionId ?? null,
  });
}

function ChatTab({
  tab,
  project,
  workspace,
  intent,
  onOpenAgentSettings,
  onContinueInTerminal,
}: {
  tab: WorkspaceTab;
  project: Project | null;
  workspace: Workspace | null;
  intent?: ChatLaunchIntent;
  onOpenAgentSettings: () => void;
  onContinueInTerminal: (session: AgentSessionRecord, executable: string) => void;
}) {
  const { split, toggle: toggleSplit, setDirty: setSplitDirty } = useSplit();
  const effectiveProject = useMemo(
    () => (project && tab.cwd ? { ...project, path: tab.cwd } : project),
    // Objeto estável: o chat reage a mudanças de projeto.
    [project?.id, project?.path, tab.cwd],
  );
  const patch = useWorkspaceTabs((state) => state.patch);
  const onChatMeta = useCallback((agentId: string, firstPrompt: string) => {
    const title = firstPrompt.replace(/\s+/g, ' ').trim();
    patch(tab.id, {
      agentId: tab.agentId ?? agentId,
      ...(tab.title.startsWith('Chat ·') && title
        ? { title: title.length > 52 ? `${title.slice(0, 51).trimEnd()}…` : title }
        : {}),
    });
  }, [patch, tab.id, tab.agentId, tab.title]);
  return (
    <div className="chat-split">
    <ChatWorkspace
      project={effectiveProject}
      workspace={workspace}
      initialProvider={intent?.provider}
      initialPrompt={intent?.prompt || undefined}
      initialSessionId={tab.sessionId}
      onChatMeta={onChatMeta}
      onSessionChange={(sessionId) => {
        if (sessionId !== (tab.sessionId ?? null)) patch(tab.id, { sessionId });
      }}
      onNewChat={() => openNewChat(tab)}
      onFocusSession={(sessionId) => {
        const existing = useWorkspaceTabs
          .getState()
          .tabs.find(
            (item) =>
              item.kind === 'chat' &&
              item.id !== tab.id &&
              item.projectId === tab.projectId &&
              item.sessionId === sessionId,
          );
        if (existing) useWorkspaceTabs.getState().activate(existing.id);
        return Boolean(existing);
      }}
      onOpenSessionInNewTab={(session) => openNewChat(tab, session.id)}
      onOpenAgentSettings={onOpenAgentSettings}
      onContinueInTerminal={onContinueInTerminal}
      onToggleSplit={toggleSplit}
      split={split}
    />
    {split && <SplitPane project={effectiveProject} workspace={workspace} onClose={toggleSplit} onDirtyChange={setSplitDirty} onOpenAgentSettings={onOpenAgentSettings} />}
    </div>
  );
}
