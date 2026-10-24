import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  Panel,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type OnNodeDrag,
} from '@xyflow/react';
import {
  Activity,
  FolderOpen,
  FolderTree,
  Globe,
  GitBranch,
  LayoutGrid,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  ScanSearch,
  SlidersHorizontal,
  SquareTerminal,
  Trash2,
  X,
  ListTodo,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { AgentSessionRecord, PanelKind, Project, Workspace } from '@cactos-ide/shared-types';
import { CanvasNode } from './components/CanvasNode';
import { ChatWorkspace } from './components/ChatWorkspace';
import { ConsoleWorkspace } from './components/ConsoleWorkspace';
import { applySavedAppearance, SettingsDialog } from './components/SettingsDialog';
import { HomeView, type TemplatePreset } from './components/HomeView';
import { CenterWorkspace, type CenterMode, type CenterTab } from './components/CenterWorkspace';
import { RightPanel, type RightTool } from './components/RightPanel';
import { Sidebar } from './components/Sidebar';
import {
  createProject,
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
  loadEditorState,
  saveEditorState,
  parseAgentEvent,
  selectDirectory,
  startProcess,
  runtimeErrorMessage,
} from './lib/runtime';
import { useIdeStore } from './stores/ide-store';
import { readStoredPreferences } from './lib/preferences-storage';

export type ViewMode = 'home' | 'canvas' | 'console' | 'chat';
type CanvasPreferences = { snapToGrid: boolean; minimap: boolean };
type ChatLaunchIntent = { id: number; provider: 'codex' | 'claude' | 'gemini'; prompt: string };

const HEADER_TOOL_ITEMS: Array<{ tool: RightTool; label: string; icon: LucideIcon; shortcut?: string; secondary?: boolean }> = [
  { tool: 'explorer', label: 'Explorador de arquivos', icon: FolderTree },
  { tool: 'git', label: 'Controle de versão', icon: GitBranch },
  { tool: 'agents', label: 'Agentes', icon: Users },
  { tool: 'tasks', label: 'Tarefas', icon: ListTodo },
  { tool: 'inspector', label: 'Controles e ferramentas', icon: SlidersHorizontal },
  { tool: 'processes', label: 'Monitoramento', icon: Activity, secondary: true },
  { tool: 'browser', label: 'Navegador', icon: Globe, secondary: true },
];

function getCanvasPreferences(): CanvasPreferences {
  try {
    const preferences = JSON.parse(readStoredPreferences() ?? '{}') as Partial<CanvasPreferences>;
    return { snapToGrid: preferences.snapToGrid ?? true, minimap: preferences.minimap ?? true };
  } catch {
    return { snapToGrid: true, minimap: true };
  }
}

const DEMO_PROJECTS: Project[] = [
  { id: 'p_finance', name: 'Sistema Financeiro', path: '~/demo/projeto', createdAt: '', updatedAt: '' },
  { id: 'p_ponto', name: 'Sistema de Ponto', path: '~/demo/sistema-ponto', createdAt: '', updatedAt: '' },
  { id: 'p_connect', name: 'ConnectHub', path: '~/demo/connecthub', createdAt: '', updatedAt: '' },
  { id: 'p_exp', name: 'Projeto Experimental', path: '~/demo/experimental', createdAt: '', updatedAt: '' },
];

const DEMO_WORKSPACES: Workspace[] = [
  { id: 'ws_api', projectId: 'p_finance', name: 'Desenvolvimento de API', layout: 'fullstack', createdAt: '', updatedAt: '' },
  { id: 'ws_fe', projectId: 'p_finance', name: 'Frontend Dashboard', layout: 'default', createdAt: '', updatedAt: '' },
  { id: 'ws_review', projectId: 'p_finance', name: 'Revisão de Código', layout: 'default', createdAt: '', updatedAt: '' },
  { id: 'ws_e2e', projectId: 'p_finance', name: 'Testes E2E', layout: 'default', createdAt: '', updatedAt: '' },
  { id: 'ws_bugs', projectId: 'p_finance', name: 'Correção de Bugs', layout: 'default', createdAt: '', updatedAt: '' },
];

function demoWorkspacesForProject(projectId: string): Workspace[] {
  return DEMO_WORKSPACES.filter((workspace) => workspace.projectId === projectId);
}

const LOVABLE_INITIAL_NODES: Node[] = [
  {
    id: 'n_mvl36r4m0spj',
    type: 'canvas',
    position: { x: 0, y: 416 },
    style: { width: 220 },
    data: {
      kind: 'project',
      title: 'Sistema Financeiro',
      path: '~/demo/projeto',
      branch: 'main',
      files: '128',
    },
  },
  {
    id: 'n_mvl36r4m10c9',
    type: 'canvas',
    position: { x: 540, y: 416 },
    style: { width: 420, height: 380 },
    data: {
      kind: 'agent',
      title: 'Claude Arquiteto',
      provider: 'anthropic',
      subtitle: 'claude-sim-4 · Arquiteto · Sistema Financeiro',
    },
  },
  {
    id: 'n_mvl36r4m2cq6',
    type: 'canvas',
    position: { x: 1080, y: 52 },
    style: { width: 420, height: 380 },
    data: {
      kind: 'agent',
      title: 'Codex Frontend',
      provider: 'codex',
      subtitle: 'codex-sim-2 · Frontend · Sistema Financeiro',
    },
  },
  {
    id: 'n_mvl36r4m3ovt',
    type: 'canvas',
    position: { x: 1080, y: 468 },
    style: { width: 420, height: 380 },
    data: {
      kind: 'agent',
      title: 'Codex Backend',
      provider: 'codex',
      subtitle: 'codex-sim-2 · Backend · Sistema Financeiro',
    },
  },
  {
    id: 'n_mvl36r4m4kpx',
    type: 'canvas',
    position: { x: 1080, y: 884 },
    style: { width: 420, height: 380 },
    data: {
      kind: 'agent',
      title: 'Gemini QA',
      provider: 'google',
      subtitle: 'gemini-sim-pro · QA · Sistema Financeiro',
    },
  },
  {
    id: 'n_mvl36r4m5dtj',
    type: 'canvas',
    position: { x: 1620, y: 312 },
    style: { width: 520, height: 320 },
    data: {
      kind: 'terminal',
      title: 'Terminal Testes',
    },
  },
  {
    id: 'n_mvl36r4m6sl6',
    type: 'canvas',
    position: { x: 2160, y: 416 },
    style: { width: 220 },
    data: {
      kind: 'git',
      title: 'Git',
      branch: 'feature/auth',
      pending: '4',
      lastCommit: 'feat: sessão',
    },
  },
];

const LOVABLE_INITIAL_EDGES: Edge[] = [
  { id: 'e_mvl36r4m7ywm', source: 'n_mvl36r4m0spj', target: 'n_mvl36r4m10c9', animated: true },
  { id: 'e_mvl36r4m8l7j', source: 'n_mvl36r4m10c9', target: 'n_mvl36r4m2cq6', label: '→ delegação', animated: true },
  { id: 'e_mvl36r4m9tkv', source: 'n_mvl36r4m10c9', target: 'n_mvl36r4m3ovt', label: '→ delegação', animated: true },
  { id: 'e_mvl36r4magpl', source: 'n_mvl36r4m10c9', target: 'n_mvl36r4m4kpx', label: '→ delegação', animated: true },
  { id: 'e_mvl36r4mbgft', source: 'n_mvl36r4m2cq6', target: 'n_mvl36r4m5dtj', animated: true },
  { id: 'e_mvl36r4mc6aj', source: 'n_mvl36r4m3ovt', target: 'n_mvl36r4m5dtj', animated: true },
  { id: 'e_mvl36r4md19v', source: 'n_mvl36r4m4kpx', target: 'n_mvl36r4m5dtj', animated: true },
  { id: 'e_mvl36r4meiuu', source: 'n_mvl36r4m5dtj', target: 'n_mvl36r4m6sl6', animated: true },
];

export function App() {
  const [viewMode, setViewMode] = useState<ViewMode>('canvas');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [nodes, setNodes, onNodesChangeState] = useNodesState(isTauriRuntime ? [] : LOVABLE_INITIAL_NODES);
  const [edges, setEdges, onEdgesChangeState] = useEdgesState(isTauriRuntime ? [] : LOVABLE_INITIAL_EDGES);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatIntent, setChatIntent] = useState<ChatLaunchIntent | null>(null);
  const [activeCenterTab, setActiveCenterTab] = useState<CenterTab>({ kind: 'mode', id: 'canvas' });
  const [openFiles, setOpenFiles] = useState<string[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [diffOriginal, setDiffOriginal] = useState<string | null>(null);
  const [dirtyFiles, setDirtyFiles] = useState<Record<string, boolean>>({});
  const [editorStateHydrated, setEditorStateHydrated] = useState(false);
  const [mountedModes, setMountedModes] = useState<Set<CenterMode>>(() => new Set(['home', 'canvas']));
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [runCommand, setRunCommand] = useState('pnpm dev');
  const [runError, setRunError] = useState('');
  const [canvasPreferences, setCanvasPreferences] = useState<CanvasPreferences>(getCanvasPreferences);
  const [agentSessions, setAgentSessions] = useState<AgentSessionRecord[]>([]);
  const [workspaceOptions, setWorkspaceOptions] = useState<Workspace[]>(isTauriRuntime ? [] : DEMO_WORKSPACES);
  const [workspacesByProject, setWorkspacesByProject] = useState<Record<string, Workspace[]>>(() => {
    if (isTauriRuntime) return {};
    return DEMO_PROJECTS.reduce<Record<string, Workspace[]>>((result, project) => {
      result[project.id] = demoWorkspacesForProject(project.id);
      return result;
    }, {});
  });
  const [activeTool, setActiveTool] = useState<RightTool>('agents');

  const setProjects = useIdeStore((state) => state.setProjects);
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);
  const setActiveProject = useIdeStore((state) => state.setActiveProject);
  const activeWorkspace = useIdeStore((state) => state.activeWorkspace);
  const setActiveWorkspace = useIdeStore((state) => state.setActiveWorkspace);
  const terminalCount = nodes.filter((node) => node.data.kind === 'terminal').length;

  const ensureModeMounted = useCallback((mode: CenterMode) => {
    setMountedModes((current) => current.has(mode) ? current : new Set([...current, mode]));
  }, []);

  const selectMode = useCallback((mode: CenterMode) => {
    ensureModeMounted(mode);
    setViewMode(mode);
    setActiveCenterTab({ kind: 'mode', id: mode });
  }, [ensureModeMounted]);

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
          setSelectedNodeIds((current) => change.selected
            ? [...new Set([...current, change.id])]
            : current.filter((id) => id !== change.id));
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

  const handleApplyTemplate = useCallback(
    (template: TemplatePreset) => {
      const kindsByTemplate: Record<TemplatePreset, string[]> = {
        empty: [], fullstack: ['project', 'agent', 'terminal', 'git'],
        review: ['project', 'agent', 'git'], bugfix: ['project', 'agent', 'terminal'],
        tests: ['project', 'agent', 'terminal'], deploy: ['project', 'terminal', 'git'],
        multiagent: ['project', 'agent', 'terminal'],
        workspace_complete: ['project', 'agent', 'terminal', 'git', 'browser', 'tasks', 'note'],
      };
      const presetNodes = template === 'empty'
        ? []
        : LOVABLE_INITIAL_NODES.filter((node) => kindsByTemplate[template].includes(String(node.data.kind)));
      const presetIds = new Set(presetNodes.map((node) => node.id));
      const presetEdges = template === 'empty'
        ? []
        : LOVABLE_INITIAL_EDGES.filter((edge) => presetIds.has(edge.source) && presetIds.has(edge.target));

      if (activeWorkspace) {
        void (async () => {
          await Promise.all([
            ...nodes.map((node) => deleteWorkspacePanel(node.id)),
            ...edges.map((edge) => deleteWorkspaceConnection(edge.id)),
          ]);
          await Promise.all(presetNodes.map((node) => saveWorkspacePanel({
            id: node.id,
            workspaceId: activeWorkspace.id,
            title: String(node.data.title ?? 'Painel'),
            kind: (node.data.kind as PanelKind) ?? 'note',
            x: node.position.x,
            y: node.position.y,
            width: Number(node.style?.width ?? 380),
            height: Number(node.style?.height ?? 280),
            data: node.data as Record<string, unknown>,
          })));
          await Promise.all(presetEdges.map((edge) => saveWorkspaceConnection({
            id: edge.id,
            workspaceId: activeWorkspace.id,
            sourcePanelId: edge.source,
            targetPanelId: edge.target,
            ...(typeof edge.label === 'string' ? { label: edge.label } : {}),
          })));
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
      selectMode('canvas');
    },
    [activeWorkspace, edges, nodes, removeNode, selectMode, setEdges, setNodes],
  );

  const activateWorkspace = useCallback(async (workspace: Workspace) => {
    setActiveWorkspace(workspace);
    selectMode('canvas');
    if (!isTauriRuntime) {
      const sampleNodes = workspace.id === 'ws_api' ? LOVABLE_INITIAL_NODES : [];
      const sampleIds = new Set(sampleNodes.map((node) => node.id));
      setNodes(sampleNodes.map((node) => ({ ...node, data: { ...node.data, onDelete: removeNode } })));
      setEdges(workspace.id === 'ws_api' ? LOVABLE_INITIAL_EDGES.filter((edge) => sampleIds.has(edge.source) && sampleIds.has(edge.target)) : []);
      return;
    }
    try {
      const [panels, connections] = await Promise.all([
        loadWorkspacePanels(workspace.id),
        loadWorkspaceConnections(workspace.id),
      ]);
      setNodes(panels.map((panel) => ({
        id: panel.id,
        type: 'canvas',
        position: { x: panel.x, y: panel.y },
        style: { width: panel.width, height: panel.height },
        data: { ...panel.data, kind: panel.kind, title: panel.title, onDelete: removeNode },
      })));
      setEdges(connections.map((connection) => ({
        id: connection.id,
        source: connection.sourcePanelId,
        target: connection.targetPanelId,
        label: connection.label,
        animated: true,
      })));
    } catch {
      setNodes([]);
      setEdges([]);
    }
  }, [removeNode, selectMode, setActiveWorkspace, setEdges, setNodes]);

  const addCanvasPanel = useCallback((kind: PanelKind) => {
    const titles: Record<PanelKind, string> = {
      agent: 'Novo agente', terminal: 'Terminal', editor: 'Editor', note: 'Nota',
      git: 'Git', browser: 'Browser', tasks: 'Tarefas',
    };
    const id = `panel-${crypto.randomUUID()}`;
    const position = { x: 80 + (nodes.length % 4) * 460, y: 80 + Math.floor(nodes.length / 4) * 320 };
    const data = { kind, title: titles[kind], onDelete: removeNode };
    const node: Node = { id, type: 'canvas', position, style: { width: 380, height: 280 }, data };
    setNodes((current) => [...current, node]);
    if (activeWorkspace) {
      void saveWorkspacePanel({
        id, workspaceId: activeWorkspace.id, title: titles[kind], kind,
        x: position.x, y: position.y, width: 380, height: 280, data,
      });
    }
  }, [activeWorkspace, nodes.length, removeNode, setNodes]);

  const autoLayoutCanvas = useCallback(() => {
    const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
    const laidOut = nodes.map((node, index) => {
      const position = { x: (index % columns) * 480, y: Math.floor(index / columns) * 320 };
      if (activeWorkspace) {
        const kind = (node.data.kind as PanelKind) ?? 'note';
        void saveWorkspacePanel({
          id: node.id, workspaceId: activeWorkspace.id,
          title: String(node.data.title ?? 'Painel'), kind,
          x: position.x, y: position.y,
          width: Number(node.measured?.width ?? node.width ?? 380),
          height: Number(node.measured?.height ?? node.height ?? 280),
          data: node.data as Record<string, unknown>,
        });
      }
      return { ...node, position };
    });
    setNodes(laidOut);
  }, [activeWorkspace, nodes, setNodes]);

  const activateProject = useCallback(
    async (project: Project) => {
      setActiveProject(project);
      await touchProject(project.id);
      const loaded = await listWorkspaces(project.id);
      const availableWorkspaces = loaded.length > 0 ? loaded : isTauriRuntime ? [] : demoWorkspacesForProject(project.id);
      setWorkspacesByProject((current) => ({ ...current, [project.id]: availableWorkspaces }));
      setWorkspaceOptions(availableWorkspaces);
      const chosen = availableWorkspaces[0] ?? null;
      setActiveWorkspace(chosen);
      if (chosen) {
        const panels = await loadWorkspacePanels(chosen.id);
        const conns = await loadWorkspaceConnections(chosen.id);
        setNodes(panels.map((p) => ({
          id: p.id,
          type: 'canvas',
          position: { x: p.x, y: p.y },
          style: { width: p.width, height: p.height },
          data: { ...p.data, kind: p.kind, title: p.title, onDelete: removeNode },
        })));
        setEdges(conns.map((c) => ({
          id: c.id,
          source: c.sourcePanelId,
          target: c.targetPanelId,
          label: c.label,
          animated: true,
        })));
      } else {
        setNodes([]);
        setEdges([]);
      }
    },
    [removeNode, setActiveProject, setActiveWorkspace, setEdges, setNodes],
  );

  const openEditorFile = useCallback((filePath: string, original: string | null = null) => {
    setOpenFiles((current) => current.includes(filePath) ? current : [...current, filePath]);
    setActiveFile(filePath);
    setDiffOriginal(original);
    setActiveCenterTab({ kind: 'file', id: filePath });
  }, []);

  const focusEditor = useCallback(() => {
    if (activeFile) {
      setActiveCenterTab({ kind: 'file', id: activeFile });
      return;
    }
    if (openFiles[0]) setActiveCenterTab({ kind: 'file', id: openFiles[0] });
  }, [activeFile, openFiles]);

  const closeEditorFile = useCallback((filePath: string) => {
    if (dirtyFiles[filePath] && !window.confirm(`O arquivo ${filePath} tem alterações não salvas. Fechar mesmo assim?`)) return;
    setOpenFiles((current) => {
      const next = current.filter((path) => path !== filePath);
      if (activeFile === filePath) {
        const nextActive = next[next.length - 1] ?? null;
        setActiveFile(nextActive);
        setDiffOriginal(null);
        setActiveCenterTab(nextActive ? { kind: 'file', id: nextActive } : { kind: 'mode', id: viewMode === 'home' ? 'canvas' : viewMode });
      }
      return next;
    });
    setDirtyFiles((current) => {
      if (!(filePath in current)) return current;
      const next = { ...current };
      delete next[filePath];
      return next;
    });
  }, [activeFile, dirtyFiles, viewMode]);

  const handleToolChange = useCallback((tool: RightTool) => {
    setActiveTool(tool);
    setRightPanelOpen(true);
    if (tool === 'code') focusEditor();
  }, [focusEditor]);

  useEffect(() => {
    applySavedAppearance();
    const updatePreferences = (event: Event) => {
      const customEvent = event as CustomEvent<CanvasPreferences>;
      setCanvasPreferences({ snapToGrid: customEvent.detail.snapToGrid, minimap: customEvent.detail.minimap });
    };
    window.addEventListener('cactos-ide:preferences', updatePreferences);
    return () => window.removeEventListener('cactos-ide:preferences', updatePreferences);
  }, []);

  useEffect(() => {
    window.dispatchEvent(new Event('cactos-ide:layout-changed'));
  }, [sidebarCollapsed, rightPanelOpen, viewMode]);

  useEffect(() => {
    let cancelled = false;
    setEditorStateHydrated(false);
    setOpenFiles([]);
    setActiveFile(null);
    setDiffOriginal(null);
    setDirtyFiles({});
    if (!activeWorkspace) {
      setEditorStateHydrated(true);
      return () => { cancelled = true; };
    }
    void loadEditorState(activeWorkspace.id).then((state) => {
      if (cancelled) return;
      setOpenFiles(state?.openFiles ?? []);
      setActiveFile(state?.activeFile ?? null);
      setActiveCenterTab(state?.activeFile ? { kind: 'file', id: state.activeFile } : { kind: 'mode', id: viewMode === 'home' ? 'canvas' : viewMode });
      setEditorStateHydrated(true);
    }).catch(() => {
      if (!cancelled) setEditorStateHydrated(true);
    });
    return () => { cancelled = true; };
  }, [activeWorkspace?.id]);

  useEffect(() => {
    if (!activeWorkspace || !editorStateHydrated) return;
    void saveEditorState(activeWorkspace.id, { openFiles, activeFile });
  }, [activeFile, activeWorkspace?.id, editorStateHydrated, openFiles]);

  useEffect(() => {
    const openAgentChat = (event: Event) => {
      const detail = (event as CustomEvent<{ provider: string; prompt: string }>).detail;
      const provider = detail.provider === 'google' ? 'gemini' : detail.provider === 'anthropic' ? 'claude' : 'codex';
      setChatIntent({ id: Date.now(), provider, prompt: detail.prompt });
      selectMode('chat');
    };
    window.addEventListener('cactos-ide:open-agent-chat', openAgentChat);
    return () => window.removeEventListener('cactos-ide:open-agent-chat', openAgentChat);
  }, [selectMode]);

  useEffect(() => {
    if (!activeProject || !isTauriRuntime) {
      setAgentSessions([]);
      return;
    }
    let disposed = false;
    const refreshSessions = () => {
      void listAgentSessions(activeProject.path).then((sessions) => {
        if (!disposed) setAgentSessions(sessions);
      }).catch(() => { if (!disposed) setAgentSessions([]); });
    };
    refreshSessions();
    let unlistenEvent: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    void listen<unknown>('agent-event', (event) => {
      const parsed = parseAgentEvent(event.payload);
      if (parsed.eventType.includes('thread.started')) refreshSessions();
    }).then((cleanup) => { if (disposed) cleanup(); else unlistenEvent = cleanup; });
    void listen('agent-session-exit', refreshSessions).then((cleanup) => { if (disposed) cleanup(); else unlistenExit = cleanup; });
    return () => { disposed = true; unlistenEvent?.(); unlistenExit?.(); };
  }, [activeProject?.path]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await initializeRuntime();
      const list = await listProjects();
      if (!cancelled) {
        const effectiveProjects = list.length > 0 ? list : isTauriRuntime ? [] : DEMO_PROJECTS;
        setProjects(effectiveProjects);
        const workspaceEntries = await Promise.all(effectiveProjects.map(async (project) => {
          const loaded = await listWorkspaces(project.id);
          return [project.id, loaded.length > 0 ? loaded : isTauriRuntime ? [] : demoWorkspacesForProject(project.id)] as const;
        }));
        const loadedWorkspacesByProject = Object.fromEntries(workspaceEntries);
        setWorkspacesByProject(loadedWorkspacesByProject);
        const defaultProj = effectiveProjects[0];
        setActiveProject(defaultProj ?? null);
        if (defaultProj) {
          const availableWorkspaces = loadedWorkspacesByProject[defaultProj.id] ?? [];
          if (cancelled) return;
          setWorkspaceOptions(availableWorkspaces);
          const defaultWorkspace = availableWorkspaces[0] ?? null;
          setActiveWorkspace(defaultWorkspace);
          if (defaultWorkspace && isTauriRuntime) {
            const [panels, connections] = await Promise.all([
              loadWorkspacePanels(defaultWorkspace.id),
              loadWorkspaceConnections(defaultWorkspace.id),
            ]);
            if (cancelled) return;
            setNodes(panels.map((panel) => ({
              id: panel.id,
              type: 'canvas',
              position: { x: panel.x, y: panel.y },
              style: { width: panel.width, height: panel.height },
              data: { ...panel.data, kind: panel.kind, title: panel.title, onDelete: removeNode },
            })));
            setEdges(connections.map((connection) => ({
              id: connection.id,
              source: connection.sourcePanelId,
              target: connection.targetPanelId,
              label: connection.label,
              animated: true,
            })));
          }
        } else {
          setWorkspaceOptions([]);
          setActiveWorkspace(null);
          setNodes([]);
          setEdges([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [setActiveProject, setActiveWorkspace, setEdges, setNodes, setProjects, removeNode]);

  // Atalhos globais da IDE
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const modifier = e.ctrlKey || e.metaKey;
      if (!modifier) return;
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarCollapsed((current) => !current);
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setCommandOpen(true);
      } else if (e.key.toLowerCase() === 'w' && activeFile) {
        e.preventDefault();
        closeEditorFile(activeFile);
      } else if (e.key === 'Tab' && openFiles.length > 1) {
        e.preventDefault();
        const activeIndex = activeFile ? openFiles.indexOf(activeFile) : -1;
        const nextFile = openFiles[(activeIndex + 1) % openFiles.length];
        setActiveFile(nextFile);
        setDiffOriginal(null);
        setActiveCenterTab({ kind: 'file', id: nextFile });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeFile, closeEditorFile, openFiles]);

  const handleCreatedWorkspace = (workspace: Workspace) => {
    setWorkspaceOptions((prev) => [...prev, workspace]);
    setWorkspacesByProject((current) => ({ ...current, [workspace.projectId]: [...(current[workspace.projectId] ?? []), workspace] }));
    setNewWorkspaceOpen(false);
    void activateWorkspace(workspace);
  };

  const nodeTypes = useMemo(() => ({ canvas: CanvasNode }), []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground font-sans">
      {/* 1. HEADER: marca à esquerda e uma única toolbar global à direita */}
      <header className="cactos-app-header chrome-glass relative z-20 shrink-0 border-b border-border px-2">
        <div className="cactos-header-left">
          <img src="/brand/cactos-wordmark-green.png" alt="Cactos IDE" className="cactos-header-wordmark" />
          <button
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            aria-label="Alternar sidebar esquerda"
            title="Alternar sidebar esquerda (⌘/Ctrl + B)"
            className="cactos-header-icon-button"
          >
            <PanelLeft className="size-4" />
          </button>
        </div>

        <div className="cactos-header-tools" aria-label="Ferramentas da IDE">
          {HEADER_TOOL_ITEMS.map(({ tool, label, icon: Icon, shortcut, secondary }) => (
            <button
              key={tool}
              type="button"
              className={`header-tool-button ${secondary ? 'header-tool-secondary' : ''} ${activeTool === tool && rightPanelOpen ? 'is-active' : ''}`}
              onClick={() => handleToolChange(tool)}
              title={`${label}${shortcut ? ` · ${shortcut}` : ''}`}
              aria-label={label}
            >
              <Icon className="size-3.5" />
            </button>
          ))}
          <button type="button" className={`cactos-header-icon-button ${rightPanelOpen ? 'is-active' : ''}`} onClick={() => setRightPanelOpen((current) => !current)} aria-label="Alternar sidebar direita" title="Alternar sidebar direita">
            <PanelRight className="size-4" />
          </button>
        </div>
      </header>

      {/* 2. MAIN BODY (Sidebar + Main View + Right Panel) */}
      <div className="relative flex min-h-0 min-w-0 flex-1">
        {/* Sidebar */}
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          viewMode={viewMode}
          onGoHome={() => selectMode('home')}
          onOpenTasks={() => handleToolChange('tasks')}
          projects={projects}
          activeProject={activeProject}
          onProjectSelect={(proj) => {
            void activateProject(proj);
            selectMode('canvas');
          }}
          workspacesByProject={workspacesByProject}
          activeWorkspace={activeWorkspace}
          onWorkspaceSelect={(ws, project) => {
            void (async () => {
              if (activeProject?.id !== project.id) await activateProject(project);
              await activateWorkspace(ws);
            })();
          }}
          onCreateWorkspace={(project) => {
            if (project && activeProject?.id !== project.id) {
              void activateProject(project).then(() => setNewWorkspaceOpen(true));
            } else {
              setNewWorkspaceOpen(true);
            }
          }}
          onOpenNewProject={() => setNewProjectOpen(true)}
          onOpenCommandPalette={() => setCommandOpen(true)}
          onOpenSettings={() => {
            setSettingsOpen(true);
          }}
          agentSessions={agentSessions}
          terminalCount={terminalCount}
          onOpenAgents={() => handleToolChange('agents')}
          onOpenTerminal={() => handleToolChange('terminal')}
        />

        <CenterWorkspace
          project={activeProject}
          activeTab={activeCenterTab}
          openFiles={openFiles}
          activeFile={activeFile}
          diffOriginal={diffOriginal}
          dirtyFiles={dirtyFiles}
          onSelectMode={(mode) => selectMode(mode)}
          onSelectFile={(filePath) => {
            setActiveFile(filePath);
            setDiffOriginal(null);
            setActiveCenterTab({ kind: 'file', id: filePath });
          }}
          onCloseFile={closeEditorFile}
          onDirtyChange={(filePath, dirty) => setDirtyFiles((current) => current[filePath] === dirty ? current : { ...current, [filePath]: dirty })}
          onExitDiff={() => setDiffOriginal(null)}
          modeContent={{
            ...(mountedModes.has('home') ? { home: <HomeView
              projects={projects}
              workspaces={workspaceOptions}
              activeProject={activeProject}
              onSelectWorkspace={(ws, proj) => {
                setActiveProject(proj);
                void activateWorkspace(ws);
                selectMode('canvas');
              }}
              onOpenNewProject={() => setNewProjectOpen(true)}
              onApplyTemplate={handleApplyTemplate}
            /> } : {}),
            ...(mountedModes.has('chat') ? { chat: <ChatWorkspace
              key={chatIntent?.id ?? 'new-chat'}
              project={activeProject}
              workspace={activeWorkspace}
              initialProvider={chatIntent?.provider}
              initialPrompt={chatIntent?.prompt}
            /> } : {}),
            ...(mountedModes.has('console') ? { console: <ConsoleWorkspace project={activeProject} /> } : {}),
            ...(mountedModes.has('canvas') ? { canvas: <main className="relative h-full min-w-0 overflow-hidden bg-background">
              <div className="relative h-full w-full">
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onNodeDragStop={onNodeDragStop}
                  onNodeDoubleClick={(_event, node) => {
                    const kind = node.data.kind as PanelKind | undefined;
                    const toolByKind: Record<string, RightTool> = {
                      project: 'explorer', editor: 'code', agent: 'cli', terminal: 'terminal',
                      git: 'git', browser: 'browser', note: 'notes', tasks: 'tasks',
                    };
                    handleToolChange(toolByKind[kind ?? ''] ?? 'inspector');
                  }}
                  nodeTypes={nodeTypes}
                  fitView
                  fitViewOptions={{ padding: 0.28, minZoom: 0.2, maxZoom: 0.7 }}
                  snapToGrid={canvasPreferences.snapToGrid}
                  snapGrid={[18, 18]}
                  minZoom={0.2}
                  maxZoom={2}
                  defaultEdgeOptions={{ animated: true }}
                >
                  <CanvasInitialFit key={activeWorkspace?.id ?? activeProject?.id ?? 'empty'} nodeCount={nodes.length} />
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
                  {canvasPreferences.minimap && <MiniMap pannable zoomable position="bottom-right" />}
                  <Controls showInteractive={false} position="bottom-left" />
                </ReactFlow>
              </div>
            </main> } : {}),
          }}
        />

        {/* Sidebar direita global, preservada ao alternar os modos */}
        <RightPanel
          open={rightPanelOpen}
          onClose={() => setRightPanelOpen(false)}
          project={activeProject}
          workspace={activeWorkspace}
          activeTool={activeTool}
          activeFile={activeFile}
          onOpenFile={openEditorFile}
          onOpenDiff={(filePath, original) => openEditorFile(filePath, original)}
          onFocusEditor={focusEditor}
        />
      </div>

      <footer className="density-secondary chrome-glass flex h-7 shrink-0 items-center gap-3 border-t border-border px-2 text-[10px] text-faint">
        <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-ok" />Pronto</span>
        <span className="h-3 w-px bg-border" />
        <span>{activeProject?.name ?? 'Nenhum projeto'}</span>
        <span className="h-3 w-px bg-border" />
        <span className="flex items-center gap-1"><SquareTerminal className="size-3" />Terminais: {terminalCount}</span>
        <span className="ml-auto">{nodes.length} nós · {edges.length} conexões</span>
        <span className="hidden md:inline">Ctrl+K comandos · arraste para organizar</span>
      </footer>

      {/* 3. MODALS (Command Palette, New Project, New Workspace) */}
      {/* Command Palette */}
      {commandOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-24 backdrop-blur-sm"
          onClick={() => setCommandOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-border bg-card p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-border pb-2">
              <Search className="size-4 text-faint" />
              <input
                type="text"
                value={commandQuery}
                onChange={(e) => setCommandQuery(e.target.value)}
                placeholder="Digite um comando ou busque no projeto..."
                autoFocus
                className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-faint"
              />
              <kbd className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-faint">
                ESC
              </kbd>
            </div>
            <div className="mt-2 space-y-1 text-xs">
              <button
                onClick={() => {
                  selectMode('home');
                  setCommandOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
              >
                <LayoutGrid className="size-3.5" />
                <span>Ir para Início & Templates</span>
              </button>
              <button
                onClick={() => {
                  selectMode('canvas');
                  setCommandOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
              >
                <LayoutGrid className="size-3.5" />
                <span>Alternar para Modo Canvas</span>
              </button>
              <button
                onClick={() => {
                  handleToolChange('agents');
                  setCommandOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
              >
                <SquareTerminal className="size-3.5" />
                <span>Abrir Sala de Agentes</span>
              </button>
              <button
                onClick={() => {
                  setNewWorkspaceOpen(true);
                  setCommandOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
              >
                <Plus className="size-3.5" />
                <span>Criar novo Workspace</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Project Modal */}
      {newProjectOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setNewProjectOpen(false)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const nameInput = form.elements.namedItem('pname') as HTMLInputElement;
              const pathInput = form.elements.namedItem('ppath') as HTMLInputElement;
              if (nameInput.value.trim() && pathInput.value.trim()) {
                const created = await createProject(nameInput.value.trim(), pathInput.value.trim());
                setProjects([...projects, created]);
                await activateProject(created);
                setNewProjectOpen(false);
              }
            }}
            className="w-full max-w-md rounded-xl border border-border bg-card p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border pb-2 mb-3">
              <div className="flex items-center gap-2 font-medium text-sm">
                <FolderOpen className="size-4 text-primary" />
                Novo Projeto
              </div>
              <button
                type="button"
                onClick={() => setNewProjectOpen(false)}
                className="text-faint hover:text-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 text-faint">Nome do Projeto</label>
                <input
                  name="pname"
                  required
                  placeholder="ex: Sistema ERP"
                  className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block mb-1 text-faint">Caminho no Sistema</label>
                <div className="flex gap-2">
                  <input
                    name="ppath"
                    required
                    placeholder="~/Developer/meu-projeto"
                    className="min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    onClick={async (event) => {
                      const form = event.currentTarget.form;
                      const selected = await selectDirectory();
                      if (selected) {
                        const pathInput = form?.elements.namedItem('ppath') as HTMLInputElement | null;
                        if (pathInput) pathInput.value = selected;
                      }
                    }}
                    className="rounded-md border border-border px-2.5 text-[11px] text-muted-foreground hover:bg-hover hover:text-foreground"
                  >
                    Procurar…
                  </button>
                </div>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewProjectOpen(false)}
                className="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-hover cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="btn-primary-glow rounded-md px-3 py-1.5 text-xs font-medium text-primary-foreground cursor-pointer"
              >
                Criar Projeto
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Workspace Modal */}
      {newWorkspaceOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setNewWorkspaceOpen(false)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const nameInput = form.elements.namedItem('wsname') as HTMLInputElement;
              if (activeProject && nameInput.value.trim()) {
                const created = await createWorkspace(activeProject.id, nameInput.value.trim());
                handleCreatedWorkspace(created);
              }
            }}
            className="w-full max-w-md rounded-xl border border-border bg-card p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border pb-2 mb-3">
              <div className="flex items-center gap-2 font-medium text-sm">
                <LayoutGrid className="size-4 text-primary" />
                Novo Workspace no Projeto {activeProject?.name}
              </div>
              <button
                type="button"
                onClick={() => setNewWorkspaceOpen(false)}
                className="text-faint hover:text-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 text-faint">Nome do Workspace</label>
                <input
                  name="wsname"
                  required
                  placeholder="ex: Microsserviço de Pagamentos"
                  className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground outline-none focus:border-primary"
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewWorkspaceOpen(false)}
                className="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-hover cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="btn-primary-glow rounded-md px-3 py-1.5 text-xs font-medium text-primary-foreground cursor-pointer"
              >
                Criar Workspace
              </button>
            </div>
          </form>
        </div>
      )}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
      {runDialogOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) setRunDialogOpen(false); }}>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (!activeProject || !runCommand.trim()) return;
              setRunError('');
              try {
                if (!isTauriRuntime) throw new Error('Execute processos pela janela desktop da Cactos IDE.');
                await startProcess(activeProject.path, runCommand.trim());
                setRunDialogOpen(false);
                handleToolChange('processes');
              } catch (caught) {
                setRunError(runtimeErrorMessage(caught, 'Não foi possível iniciar o processo.'));
              }
            }}
            className="w-[min(480px,calc(100vw-32px))] rounded-xl border border-border bg-card p-5 shadow-2xl"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="mb-1 text-sm font-semibold">Executar processo</div>
            <p className="mb-4 text-[11px] text-faint">O comando roda no diretório do projeto, sem shell intermediário.</p>
            <label className="block text-[11px] text-muted-foreground" htmlFor="run-command">Comando</label>
            <input id="run-command" autoFocus value={runCommand} onChange={(event) => setRunCommand(event.target.value)} placeholder="pnpm dev" className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] outline-none focus:border-primary" />
            {runError && <p role="alert" className="mt-2 text-[11px] text-err">{runError}</p>}
            {!activeProject && <p className="mt-2 text-[11px] text-warn">Selecione um projeto antes de executar.</p>}
            {!isTauriRuntime && <p className="mt-2 text-[11px] text-faint">Execução de processos exige a janela Tauri.</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setRunDialogOpen(false)} className="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-hover">Cancelar</button>
              <button type="submit" disabled={!isTauriRuntime || !activeProject || !runCommand.trim()} className="btn-primary-glow rounded-md px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40">Executar</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function CanvasToolbar({
  selectedCount,
  onAdd,
  onAutoLayout,
  onDeleteSelected,
}: {
  selectedCount: number;
  onAdd: (kind: PanelKind) => void;
  onAutoLayout: () => void;
  onDeleteSelected: () => void;
}) {
  const { fitView } = useReactFlow();
  const [menuOpen, setMenuOpen] = useState(false);
  const panelTypes: Array<{ kind: PanelKind; title: string }> = [
    { kind: 'agent', title: 'Agente' },
    { kind: 'terminal', title: 'Terminal' },
    { kind: 'editor', title: 'Editor' },
    { kind: 'git', title: 'Git' },
    { kind: 'browser', title: 'Browser' },
    { kind: 'note', title: 'Nota' },
    { kind: 'tasks', title: 'Tarefas' },
  ];

  return (
    <div className="relative flex h-9 items-center gap-1 rounded-lg border border-border bg-surface/95 p-1 shadow-lg backdrop-blur">
      <button
        onClick={() => setMenuOpen((open) => !open)}
        aria-label="Adicionar painel ao canvas"
        title="Adicionar painel"
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
      >
        <Plus className="size-4" />
      </button>
      <span className="mx-0.5 h-5 w-px bg-border" />
      <button
        onClick={onAutoLayout}
        aria-label="Organizar painéis"
        title="Organizar painéis"
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
      >
        <LayoutGrid className="size-3.5" />
      </button>
      <button
        onClick={() => void fitView({ padding: 0.28, duration: 250, maxZoom: 0.7 })}
        aria-label="Enquadrar todos os painéis"
        title="Enquadrar todos os painéis"
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
      >
        <ScanSearch className="size-3.5" />
      </button>
      <button
        onClick={onDeleteSelected}
        disabled={selectedCount === 0}
        aria-label="Excluir painéis selecionados"
        title={selectedCount ? 'Excluir seleção' : 'Selecione um painel para excluir'}
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground disabled:opacity-35"
      >
        <Trash2 className="size-3.5" />
      </button>
      {menuOpen && (
        <div className="absolute left-0 top-full z-30 mt-1 min-w-40 rounded-lg border border-border bg-card p-1 shadow-xl">
          {panelTypes.map(({ kind, title }) => (
            <button
              key={kind}
              onClick={() => { onAdd(kind); setMenuOpen(false); }}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-hover hover:text-foreground"
            >
              {title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CanvasInitialFit({ nodeCount }: { nodeCount: number }) {
  const { fitView } = useReactFlow();
  const hasFitted = useRef(false);
  useEffect(() => {
    if (nodeCount === 0 || hasFitted.current) return;
    hasFitted.current = true;
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.28, maxZoom: 0.7, duration: 200 });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [fitView, nodeCount]);
  return null;
}
