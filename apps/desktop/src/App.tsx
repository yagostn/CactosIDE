import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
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
  Bell,
  Bot,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Command,
  Cpu,
  Crosshair,
  FolderKanban,
  FolderOpen,
  GitBranch,
  Globe2,
  History,
  LayoutGrid,
  ListTodo,
  Maximize2,
  MessageSquare,
  NotebookPen,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Plus,
  Redo2,
  Search,
  Settings,
  Square,
  SquareTerminal,
  Trash2,
  Undo2,
  Wifi,
  X,
} from 'lucide-react';
import type { PanelKind, Project, Workspace } from '@workflow-ide/shared-types';
import { CanvasNode } from './components/CanvasNode';
import { HomeView, type TemplatePreset } from './components/HomeView';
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
  selectDirectory,
  touchProject,
} from './lib/runtime';
import { useIdeStore } from './stores/ide-store';

export type ViewMode = 'home' | 'canvas' | 'console' | 'chat';

const DEFAULT_FULLSTACK_NODES: Node[] = [
  {
    id: 'n_proj',
    type: 'canvas',
    position: { x: 0, y: 416 },
    data: { kind: 'project', title: 'Sistema Financeiro', path: '/local/sistema-financeiro' },
  },
  {
    id: 'n_claude',
    type: 'canvas',
    position: { x: 540, y: 416 },
    data: {
      kind: 'agent',
      title: 'Claude Arquiteto',
      provider: 'anthropic',
      model: 'claude-3-7-sonnet',
      role: 'Arquiteto',
    },
  },
  {
    id: 'n_codex_be',
    type: 'canvas',
    position: { x: 1080, y: 52 },
    data: {
      kind: 'agent',
      title: 'Codex Backend',
      provider: 'codex',
      model: 'codex-davinci',
      role: 'Backend',
    },
  },
  {
    id: 'n_codex_fe',
    type: 'canvas',
    position: { x: 1080, y: 468 },
    data: {
      kind: 'agent',
      title: 'Codex Frontend',
      provider: 'codex',
      model: 'codex-davinci',
      role: 'Frontend',
    },
  },
  {
    id: 'n_gemini_qa',
    type: 'canvas',
    position: { x: 1080, y: 884 },
    data: {
      kind: 'agent',
      title: 'Gemini QA',
      provider: 'google',
      model: 'gemini-2.5-pro',
      role: 'QA & Testes',
    },
  },
  {
    id: 'n_term',
    type: 'canvas',
    position: { x: 1620, y: 312 },
    data: { kind: 'terminal', title: 'Terminal Testes' },
  },
  {
    id: 'n_git',
    type: 'canvas',
    position: { x: 2160, y: 416 },
    data: { kind: 'git', title: 'Git Repositório', branch: 'main' },
  },
];

const DEFAULT_FULLSTACK_EDGES: Edge[] = [
  { id: 'e_proj_claude', source: 'n_proj', target: 'n_claude', animated: true },
  { id: 'e_claude_be', source: 'n_claude', target: 'n_codex_be', animated: true },
  { id: 'e_claude_fe', source: 'n_claude', target: 'n_codex_fe', animated: true },
  { id: 'e_claude_qa', source: 'n_claude', target: 'n_gemini_qa', animated: true },
  { id: 'e_be_term', source: 'n_codex_be', target: 'n_term', animated: true },
  { id: 'e_fe_term', source: 'n_codex_fe', target: 'n_term', animated: true },
  { id: 'e_term_git', source: 'n_term', target: 'n_git', animated: true },
];

export function App() {
  const [viewMode, setViewMode] = useState<ViewMode>('home');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [nodes, setNodes, onNodesChangeState] = useNodesState(DEFAULT_FULLSTACK_NODES);
  const [edges, setEdges, onEdgesChangeState] = useEdgesState(DEFAULT_FULLSTACK_EDGES);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [layoutsMenuOpen, setLayoutsMenuOpen] = useState(false);
  const [workspaceOptions, setWorkspaceOptions] = useState<Workspace[]>([]);
  const [activeTool, setActiveTool] = useState<RightTool>('inspector');
  const [isRunning, setIsRunning] = useState(false);

  const setProjects = useIdeStore((state) => state.setProjects);
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);
  const setActiveProject = useIdeStore((state) => state.setActiveProject);
  const activeWorkspace = useIdeStore((state) => state.activeWorkspace);
  const setActiveWorkspace = useIdeStore((state) => state.setActiveWorkspace);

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
        if (change.type === 'remove') {
          void deleteWorkspacePanel(change.id);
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
        kind,
        title,
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
        width: Math.round(node.measured?.width ?? 400),
        height: Math.round(node.measured?.height ?? 300),
        data: (existing?.data ?? {}) as Record<string, unknown>,
      });
    },
    [activeWorkspace, nodes],
  );

  const addNodeWithKind = useCallback(
    (kind: PanelKind | 'project', title: string, customData?: Record<string, unknown>) => {
      const id = `node-${kind}-${Date.now()}`;
      const x = 300 + Math.random() * 200;
      const y = 200 + Math.random() * 150;
      const newNode: Node = {
        id,
        type: 'canvas',
        position: { x, y },
        data: {
          kind,
          title,
          ...customData,
          onDelete: removeNode,
        },
      };
      setNodes((prev) => [...prev, newNode]);
      if (activeWorkspace) {
        void saveWorkspacePanel({
          id,
          workspaceId: activeWorkspace.id,
          kind: kind === 'project' ? 'note' : kind,
          title,
          x: Math.round(x),
          y: Math.round(y),
          width: 400,
          height: 300,
          data: customData ?? {},
        });
      }
      setAddMenuOpen(false);
    },
    [activeWorkspace, removeNode, setNodes],
  );

  // Template handler
  const handleApplyTemplate = useCallback(
    (preset: TemplatePreset) => {
      let presetNodes: Node[] = [];
      let presetEdges: Edge[] = [];

      switch (preset) {
        case 'empty':
          presetNodes = [
            {
              id: 'n_proj',
              type: 'canvas',
              position: { x: 100, y: 250 },
              data: { kind: 'project', title: activeProject?.name ?? 'Meu Projeto', path: activeProject?.path ?? '/local' },
            },
          ];
          presetEdges = [];
          break;
        case 'fullstack':
        case 'workspace_complete':
          presetNodes = [
            ...DEFAULT_FULLSTACK_NODES,
            {
              id: 'n_tasks',
              type: 'canvas',
              position: { x: 540, y: 884 },
              data: { kind: 'tasks', title: 'Roadmap da Release' },
            },
            {
              id: 'n_browser',
              type: 'canvas',
              position: { x: 1620, y: 700 },
              data: { kind: 'browser', title: 'App Preview', url: 'http://localhost:3000' },
            },
          ];
          presetEdges = [
            ...DEFAULT_FULLSTACK_EDGES,
            { id: 'e_claude_tasks', source: 'n_claude', target: 'n_tasks', animated: true },
          ];
          break;
        case 'review':
          presetNodes = [
            {
              id: 'n_proj',
              type: 'canvas',
              position: { x: 100, y: 300 },
              data: { kind: 'project', title: activeProject?.name ?? 'Sistema Financeiro' },
            },
            {
              id: 'n_claude',
              type: 'canvas',
              position: { x: 450, y: 200 },
              data: { kind: 'agent', title: 'Claude Revisor', provider: 'anthropic', model: 'claude-3-7-sonnet' },
            },
            {
              id: 'n_gemini',
              type: 'canvas',
              position: { x: 450, y: 600 },
              data: { kind: 'agent', title: 'Gemini Security QA', provider: 'google', model: 'gemini-2.5-pro' },
            },
            {
              id: 'n_git',
              type: 'canvas',
              position: { x: 950, y: 350 },
              data: { kind: 'git', title: 'Branch Review', branch: 'feat/auth-v2' },
            },
          ];
          presetEdges = [
            { id: 'e_pr_claude', source: 'n_proj', target: 'n_claude', animated: true },
            { id: 'e_pr_gemini', source: 'n_proj', target: 'n_gemini', animated: true },
            { id: 'e_claude_git', source: 'n_claude', target: 'n_git', animated: true },
            { id: 'e_gemini_git', source: 'n_gemini', target: 'n_git', animated: true },
          ];
          break;
        case 'bugfix':
          presetNodes = [
            {
              id: 'n_proj',
              type: 'canvas',
              position: { x: 100, y: 300 },
              data: { kind: 'project', title: activeProject?.name ?? 'Sistema Financeiro' },
            },
            {
              id: 'n_codex',
              type: 'canvas',
              position: { x: 500, y: 250 },
              data: { kind: 'agent', title: 'Codex Bugfix', provider: 'codex', model: 'codex-davinci' },
            },
            {
              id: 'n_term',
              type: 'canvas',
              position: { x: 980, y: 250 },
              data: { kind: 'terminal', title: 'Terminal Debug' },
            },
          ];
          presetEdges = [
            { id: 'e_p_c', source: 'n_proj', target: 'n_codex', animated: true },
            { id: 'e_c_t', source: 'n_codex', target: 'n_term', animated: true },
          ];
          break;
        case 'tests':
          presetNodes = [
            {
              id: 'n_proj',
              type: 'canvas',
              position: { x: 100, y: 300 },
              data: { kind: 'project', title: activeProject?.name ?? 'Sistema Financeiro' },
            },
            {
              id: 'n_gemini',
              type: 'canvas',
              position: { x: 500, y: 250 },
              data: { kind: 'agent', title: 'Gemini QA', provider: 'google', model: 'gemini-2.5-pro' },
            },
            {
              id: 'n_term',
              type: 'canvas',
              position: { x: 980, y: 250 },
              data: { kind: 'terminal', title: 'Vitest Runner' },
            },
          ];
          presetEdges = [
            { id: 'e_p_g', source: 'n_proj', target: 'n_gemini', animated: true },
            { id: 'e_g_t', source: 'n_gemini', target: 'n_term', animated: true },
          ];
          break;
        default:
          presetNodes = DEFAULT_FULLSTACK_NODES;
          presetEdges = DEFAULT_FULLSTACK_EDGES;
          break;
      }

      setNodes(
        presetNodes.map((n) => ({
          ...n,
          data: { ...n.data, onDelete: removeNode },
        })),
      );
      setEdges(presetEdges);
      setViewMode('canvas');
    },
    [activeProject, removeNode, setEdges, setNodes],
  );

  const activateProject = useCallback(
    async (project: Project) => {
      setActiveProject(project);
      await touchProject(project.id);
      const loaded = await listWorkspaces(project.id);
      setWorkspaceOptions(loaded);
      const chosen = loaded[0] ?? null;
      setActiveWorkspace(chosen);
      if (chosen) {
        const panels = await loadWorkspacePanels(chosen.id);
        const conns = await loadWorkspaceConnections(chosen.id);
        if (panels.length > 0) {
          setNodes(
            panels.map((p) => ({
              id: p.id,
              type: 'canvas',
              position: { x: p.x, y: p.y },
              data: { ...p.data, kind: p.kind, title: p.title, onDelete: removeNode },
            })),
          );
          setEdges(
            conns.map((c) => ({
              id: c.id,
              source: c.sourcePanelId,
              target: c.targetPanelId,
              label: c.label,
              animated: true,
            })),
          );
        }
      }
    },
    [removeNode, setActiveProject, setActiveWorkspace, setEdges, setNodes],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await initializeRuntime();
      const list = await listProjects();
      if (!cancelled) {
        setProjects(list);
        if (list.length > 0 && !activeProject) {
          await activateProject(list[0]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Keyboard shortcut Ctrl+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleCreatedWorkspace = (workspace: Workspace) => {
    setWorkspaceOptions((prev) => [...prev, workspace]);
    setActiveWorkspace(workspace);
    setNewWorkspaceOpen(false);
    setViewMode('canvas');
  };

  const nodeTypes = useMemo(() => ({ canvas: CanvasNode }), []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground font-sans">
      {/* 1. HEADER (44px, matching Lovable) */}
      <header className="chrome-glass relative z-20 flex h-11 shrink-0 items-center gap-2 border-b border-border px-2">
        {/* Toggle sidebar */}
        <button
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          aria-label="Alternar sidebar"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-hover hover:text-foreground active:scale-95 cursor-pointer"
        >
          <PanelLeft className="size-4" />
        </button>

        {/* Brand button -> Início */}
        <button
          onClick={() => setViewMode('home')}
          aria-label="Início"
          title="Início"
          className="flex items-center gap-2 rounded-lg py-1 pl-1 pr-2 transition-colors hover:bg-hover cursor-pointer"
        >
          <div className="flex size-6 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-primary/50 shadow-md shadow-primary/30">
            <div className="size-2.5 rotate-45 rounded-[2px] border-[1.5px] border-primary-foreground" />
          </div>
          <span className="text-[13px] font-semibold tracking-tight text-foreground">
            Workflow IDE
          </span>
        </button>

        {/* Breadcrumb */}
        <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <span className="truncate max-w-[140px]">{activeProject?.name ?? 'Sistema Financeiro'}</span>
          <ChevronRight className="size-3 text-faint" />
          <span className="truncate max-w-[160px] text-foreground font-medium">
            {activeWorkspace?.name ?? 'Desenvolvimento de API'}
          </span>
          <span className="ml-2 hidden items-center gap-1 text-[10.5px] text-faint md:flex">
            <Check className="size-3 text-ok" />
            Salvo
          </span>
        </div>

        {/* Header Right Actions */}
        <div className="ml-auto flex items-center gap-1.5">
          {/* Segmented View Switcher: Canvas | Console | Chat */}
          <div className="flex h-8 items-center gap-0.5 rounded-lg border border-border bg-background/50 p-0.5 text-xs">
            <button
              onClick={() => setViewMode('canvas')}
              title="Modo Canvas"
              className={`flex h-full items-center gap-1.5 rounded-md px-2.5 transition-all duration-150 cursor-pointer ${
                viewMode === 'canvas'
                  ? 'bg-card text-foreground font-medium shadow-sm'
                  : 'text-faint hover:text-foreground'
              }`}
            >
              <LayoutGrid className="size-3.5" />
              Canvas
            </button>
            <button
              onClick={() => {
                setViewMode('console');
                setActiveTool('terminal');
                setRightPanelOpen(true);
              }}
              title="Modo Console"
              className={`flex h-full items-center gap-1.5 rounded-md px-2.5 transition-all duration-150 cursor-pointer ${
                viewMode === 'console'
                  ? 'bg-card text-foreground font-medium shadow-sm'
                  : 'text-faint hover:text-foreground'
              }`}
            >
              <SquareTerminal className="size-3.5" />
              Console
            </button>
            <button
              onClick={() => {
                setViewMode('chat');
                setActiveTool('agents');
                setRightPanelOpen(true);
              }}
              title="Modo Chat (estilo T3 Code)"
              className={`flex h-full items-center gap-1.5 rounded-md px-2.5 transition-all duration-150 cursor-pointer ${
                viewMode === 'chat'
                  ? 'bg-card text-foreground font-medium shadow-sm'
                  : 'text-faint hover:text-foreground'
              }`}
            >
              <MessageSquare className="size-3.5" />
              Chat
            </button>
          </div>

          {/* Local Status Pill */}
          <span
            className="mr-1 hidden items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[10.5px] text-faint lg:flex"
            title="Ambiente local ativo"
          >
            <span className="size-1.5 rounded-full bg-ok" />
            Local
          </span>

          {/* Executar Button */}
          <button
            onClick={() => setIsRunning(!isRunning)}
            className="btn-primary-glow flex h-7 items-center gap-1.5 rounded-md px-3 text-xs font-medium text-primary-foreground cursor-pointer"
          >
            {isRunning ? (
              <>
                <Pause className="size-3.5 fill-current" />
                Pausar
              </>
            ) : (
              <>
                <Play className="size-3.5 fill-current" />
                Executar
              </>
            )}
          </button>

          {/* Controls: Pause / Stop / Bug */}
          <div className="flex items-center gap-0.5 rounded-lg border border-border bg-background/40 p-0.5">
            <button
              disabled={!isRunning}
              onClick={() => setIsRunning(false)}
              aria-label="Pausar"
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
            >
              <Pause className="size-3.5" />
            </button>
            <button
              disabled={!isRunning}
              onClick={() => setIsRunning(false)}
              aria-label="Parar"
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
            >
              <Square className="size-3.5" />
            </button>
            <button
              aria-label="Diagnóstico"
              onClick={() => {
                setActiveTool('agents');
                setRightPanelOpen(true);
              }}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-hover hover:text-foreground active:scale-95 cursor-pointer"
            >
              <Bug className="size-3.5" />
            </button>
          </div>

          <div className="mx-1 h-4 w-px bg-border" />

          {/* Bell / Activity Center */}
          <button
            aria-label="Central de atividades"
            onClick={() => setViewMode('home')}
            className="relative flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
          >
            <Bell className="size-3.5" />
            <span className="absolute right-0.5 top-0.5 min-w-3.5 rounded-full bg-primary px-0.5 text-center text-[8.5px] font-semibold leading-3.5 text-primary-foreground">
              4
            </span>
          </button>

          {/* History */}
          <button
            aria-label="Histórico de execuções"
            onClick={() => {
              setActiveTool('git');
              setRightPanelOpen(true);
            }}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-hover hover:text-foreground active:scale-95 cursor-pointer"
          >
            <History className="size-3.5" />
          </button>

          {/* Command Palette */}
          <button
            aria-label="Command Palette (Ctrl+K)"
            onClick={() => setCommandOpen(true)}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-hover hover:text-foreground active:scale-95 cursor-pointer"
          >
            <Command className="size-3.5" />
          </button>

          {/* Settings */}
          <button
            aria-label="Configurações"
            onClick={() => {
              setActiveTool('inspector');
              setRightPanelOpen(true);
            }}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-hover hover:text-foreground active:scale-95 cursor-pointer"
          >
            <Settings className="size-3.5" />
          </button>

          {/* Right Panel Toggle */}
          <button
            onClick={() => setRightPanelOpen(!rightPanelOpen)}
            aria-label="Alternar painel direito"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-hover hover:text-foreground active:scale-95 cursor-pointer"
          >
            <PanelRight className="size-4" />
          </button>
        </div>
      </header>

      {/* 2. MAIN BODY (Sidebar + Main View + Right Panel) */}
      <div className="relative flex min-h-0 flex-1">
        {/* Sidebar */}
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          viewMode={viewMode}
          onGoHome={() => setViewMode('home')}
          projects={projects}
          activeProject={activeProject}
          onProjectSelect={(proj) => {
            void activateProject(proj);
            setViewMode('canvas');
          }}
          workspaces={workspaceOptions}
          activeWorkspace={activeWorkspace}
          onWorkspaceSelect={(ws) => {
            setActiveWorkspace(ws);
            setViewMode('canvas');
          }}
          onCreateWorkspace={() => setNewWorkspaceOpen(true)}
          onOpenNewProject={() => setNewProjectOpen(true)}
          onOpenCommandPalette={() => setCommandOpen(true)}
          onOpenSettings={() => {
            setActiveTool('inspector');
            setRightPanelOpen(true);
          }}
          runningAgentsCount={4}
        />

        {/* Center Canvas / Home */}
        {viewMode === 'home' ? (
          <HomeView
            projects={projects}
            workspaces={workspaceOptions}
            activeProject={activeProject}
            onSelectWorkspace={(ws, proj) => {
              setActiveProject(proj);
              setActiveWorkspace(ws);
              setViewMode('canvas');
            }}
            onOpenNewProject={() => setNewProjectOpen(true)}
            onApplyTemplate={handleApplyTemplate}
          />
        ) : (
          <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
            {/* React Flow Workspace */}
            <div className="relative flex-1">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                onNodeDragStop={onNodeDragStop}
                nodeTypes={nodeTypes}
                fitView
                fitViewOptions={{ padding: 0.2 }}
                minZoom={0.2}
                maxZoom={2}
                defaultEdgeOptions={{ animated: true }}
              >
                <Background gap={18} size={1} color="oklch(30% .01 260)" />
                <Controls showInteractive={false} position="bottom-left" />
                <MiniMap
                  position="bottom-right"
                  nodeStrokeWidth={2}
                  pannable
                  zoomable
                />
              </ReactFlow>

              {/* Floating Canvas Top Toolbar (matching Lovable) */}
              <div className="absolute left-3 top-3 z-20 flex items-center gap-0.5 rounded-md border border-border bg-surface p-0.5 shadow-md">
                <button
                  onClick={() => setAddMenuOpen(!addMenuOpen)}
                  aria-label="Adicionar nó (Tab)"
                  title="Adicionar nó"
                  className={`flex size-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-hover hover:text-foreground cursor-pointer ${
                    addMenuOpen ? 'bg-card text-foreground' : ''
                  }`}
                >
                  <Plus className="size-3.5" />
                </button>

                <button
                  aria-label="Desfazer (Ctrl+Z)"
                  title="Desfazer"
                  className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                >
                  <Undo2 className="size-3.5" />
                </button>

                <button
                  aria-label="Refazer (Ctrl+Y)"
                  title="Refazer"
                  className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                >
                  <Redo2 className="size-3.5" />
                </button>

                <button
                  aria-label="Ajustar à tela"
                  title="Ajustar à tela"
                  onClick={() => {
                    const el = document.querySelector('.react-flow__controls-fitview') as HTMLElement;
                    el?.click();
                  }}
                  className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                >
                  <Maximize2 className="size-3.5" />
                </button>

                <button
                  aria-label="Centralizar"
                  title="Centralizar"
                  className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                >
                  <Crosshair className="size-3.5" />
                </button>

                <button
                  aria-label="Remover seleção"
                  title="Remover seleção"
                  onClick={() => {
                    if (nodes.length > 1) {
                      removeNode(nodes[nodes.length - 1].id);
                    }
                  }}
                  className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>

              {/* Add Node Popover */}
              {addMenuOpen && (
                <div className="absolute left-3 top-12 z-30 w-52 rounded-xl border border-border bg-surface p-1.5 shadow-2xl text-xs space-y-0.5">
                  <div className="px-2 py-1 text-[10px] font-semibold text-faint uppercase tracking-wider">
                    Adicionar Nó ao Canvas
                  </div>
                  <button
                    onClick={() =>
                      addNodeWithKind('agent', 'Claude Arquiteto', {
                        provider: 'anthropic',
                        model: 'claude-3-7-sonnet',
                        role: 'Arquiteto',
                      })
                    }
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                  >
                    <Bot className="size-3.5 text-tool-claude" />
                    <span>+ Claude Arquiteto</span>
                  </button>
                  <button
                    onClick={() =>
                      addNodeWithKind('agent', 'Codex Backend', {
                        provider: 'codex',
                        model: 'codex-davinci',
                        role: 'Backend',
                      })
                    }
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                  >
                    <Bot className="size-3.5 text-tool-codex" />
                    <span>+ Codex Backend</span>
                  </button>
                  <button
                    onClick={() =>
                      addNodeWithKind('agent', 'Gemini QA', {
                        provider: 'google',
                        model: 'gemini-2.5-pro',
                        role: 'QA & Testes',
                      })
                    }
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                  >
                    <Bot className="size-3.5 text-tool-gemini" />
                    <span>+ Gemini QA</span>
                  </button>
                  <button
                    onClick={() => addNodeWithKind('terminal', 'Terminal')}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                  >
                    <SquareTerminal className="size-3.5 text-tool-terminal" />
                    <span>+ Terminal</span>
                  </button>
                  <button
                    onClick={() => addNodeWithKind('git', 'Git Repositório', { branch: 'main' })}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                  >
                    <GitBranch className="size-3.5 text-tool-git" />
                    <span>+ Git</span>
                  </button>
                  <button
                    onClick={() => addNodeWithKind('browser', 'Navegador')}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                  >
                    <Globe2 className="size-3.5 text-tool-browser" />
                    <span>+ Navegador</span>
                  </button>
                  <button
                    onClick={() => addNodeWithKind('note', 'Nota Técnica')}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                  >
                    <NotebookPen className="size-3.5 text-tool-note" />
                    <span>+ Nota</span>
                  </button>
                  <button
                    onClick={() => addNodeWithKind('tasks', 'Tarefas')}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                  >
                    <ListTodo className="size-3.5 text-tool-board" />
                    <span>+ Tarefas</span>
                  </button>
                </div>
              )}

              {/* Layouts Dropdown (matching Lovable) */}
              <div className="absolute left-[200px] top-3 z-20">
                <button
                  onClick={() => setLayoutsMenuOpen(!layoutsMenuOpen)}
                  className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs text-muted-foreground hover:bg-hover hover:text-foreground shadow-sm cursor-pointer"
                >
                  <LayoutGrid className="size-3.5" />
                  Layouts
                  <ChevronDown className="size-3 text-faint ml-0.5" />
                </button>

                {layoutsMenuOpen && (
                  <div className="absolute left-0 top-9 z-30 w-52 rounded-xl border border-border bg-surface p-1 shadow-2xl text-xs space-y-0.5">
                    <button
                      onClick={() => {
                        handleApplyTemplate('fullstack');
                        setLayoutsMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                    >
                      <span>Multiagente Completo</span>
                    </button>
                    <button
                      onClick={() => {
                        handleApplyTemplate('review');
                        setLayoutsMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                    >
                      <span>Code Review & QA</span>
                    </button>
                    <button
                      onClick={() => {
                        handleApplyTemplate('bugfix');
                        setLayoutsMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
                    >
                      <span>Focado (Agente + Terminal)</span>
                    </button>
                    <button
                      onClick={() => {
                        handleApplyTemplate('empty');
                        setLayoutsMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-destructive hover:bg-destructive/10 cursor-pointer"
                    >
                      <span>Limpar Canvas</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </main>
        )}

        {/* Right Panel */}
        <RightPanel
          open={rightPanelOpen}
          onClose={() => setRightPanelOpen(false)}
          project={activeProject}
          workspace={activeWorkspace}
          activeTool={activeTool}
          onToolChange={setActiveTool}
        />
      </div>

      {/* 3. FOOTER (28px, matching Lovable) */}
      <footer className="density-secondary chrome-glass flex h-7 shrink-0 items-center gap-1.5 border-t border-border px-2 text-[10.5px] text-faint select-none">
        <span className="flex items-center gap-1 hover:text-foreground cursor-pointer">
          <GitBranch className="size-3" />
          main · 3●
        </span>
        <span className="flex items-center gap-1 hover:text-foreground">
          <span className="size-1.5 rounded-full bg-ok" />
          <Wifi className="size-3" />
          Local (conectado)
        </span>
        <span className="hover:text-foreground">
          {nodes.length} nós · {edges.length} conexões
        </span>
        <span className="flex items-center gap-1 hover:text-foreground">
          <Cpu className="size-3" />
          {isRunning ? 'executando' : 'ocioso'}
        </span>
        <span className="ml-auto text-faint">
          Ctrl+K comandos · Tab nós · mesa de trabalho ativa
        </span>
      </footer>

      {/* Command Palette Modal */}
      {commandOpen && (
        <div className="modal-backdrop" onMouseDown={() => setCommandOpen(false)}>
          <div
            className="command-dialog"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="command-input">
              <Search className="size-4" />
              <input
                autoFocus
                placeholder="Digite um comando, arquivo ou ação…"
                value={commandQuery}
                onChange={(e) => setCommandQuery(e.target.value)}
              />
              <kbd>ESC</kbd>
            </div>
            <div className="command-list">
              <button
                onClick={() => {
                  setViewMode('home');
                  setCommandOpen(false);
                }}
              >
                <FolderKanban className="size-4" />
                Ir para Início (Projetos & Modelos)
                <span>↵</span>
              </button>
              <button
                onClick={() => {
                  setViewMode('canvas');
                  setCommandOpen(false);
                }}
              >
                <LayoutGrid className="size-4" />
                Abrir Mesa de Trabalho (Canvas)
                <span>↵</span>
              </button>
              <button
                onClick={() => {
                  addNodeWithKind('agent', 'Claude Arquiteto', { provider: 'anthropic', model: 'claude-3-7-sonnet' });
                  setCommandOpen(false);
                }}
              >
                <Bot className="size-4 text-tool-claude" />
                Adicionar Agente Claude
                <span>↵</span>
              </button>
              <button
                onClick={() => {
                  addNodeWithKind('agent', 'Codex Backend', { provider: 'codex', model: 'codex-davinci' });
                  setCommandOpen(false);
                }}
              >
                <Bot className="size-4 text-tool-codex" />
                Adicionar Agente Codex
                <span>↵</span>
              </button>
              <button
                onClick={() => {
                  addNodeWithKind('agent', 'Gemini QA', { provider: 'google', model: 'gemini-2.5-pro' });
                  setCommandOpen(false);
                }}
              >
                <Bot className="size-4 text-tool-gemini" />
                Adicionar Agente Gemini
                <span>↵</span>
              </button>
              <button
                onClick={() => {
                  addNodeWithKind('terminal', 'Terminal');
                  setCommandOpen(false);
                }}
              >
                <SquareTerminal className="size-4 text-tool-terminal" />
                Abrir Terminal no Canvas
                <span>↵</span>
              </button>
              <button
                onClick={() => {
                  setNewProjectOpen(true);
                  setCommandOpen(false);
                }}
              >
                <Plus className="size-4" />
                Criar Novo Projeto
                <span>↵</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Project Dialog */}
      {newProjectOpen && (
        <NewProjectDialog
          onClose={() => setNewProjectOpen(false)}
          onCreated={async (project) => {
            setProjects([...projects, project]);
            await activateProject(project);
            setNewProjectOpen(false);
          }}
        />
      )}

      {/* New Workspace Dialog */}
      {newWorkspaceOpen && activeProject && (
        <NewWorkspaceDialog
          projectId={activeProject.id}
          onClose={() => setNewWorkspaceOpen(false)}
          onCreated={handleCreatedWorkspace}
        />
      )}
    </div>
  );
}

function NewProjectDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (project: Project) => void | Promise<void>;
}) {
  const [name, setName] = useState('Meu Projeto');
  const [path, setPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!path.trim()) {
      setError('Escolha um diretório existente para continuar.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onCreated(await createProject(name, path));
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível criar o projeto.');
    } finally {
      setSaving(false);
    }
  };

  const chooseDirectory = async () => {
    const selected = await selectDirectory();
    if (selected) {
      setPath(selected);
      setError('');
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="dialog-card" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <div>
            <span className="ide-label">PROJETO</span>
            <h2 className="text-base font-semibold text-foreground">Adicionar projeto</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose}>
            <X className="size-4" />
          </button>
        </header>
        <label>
          Nome
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label>
          Diretório local
          <div className="flex items-center gap-2 mt-1">
            <input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="/caminho/do/projeto"
              required
              className="flex-1"
            />
            <button type="button" className="secondary-button" onClick={() => void chooseDirectory()}>
              <FolderOpen className="size-3.5" />
              Escolher
            </button>
          </div>
        </label>
        {error && <p className="form-error">{error}</p>}
        <p className="dialog-help">
          O backend valida o diretório antes de registrar o projeto e inicializa o workspace Principal.
        </p>
        <footer>
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancelar
          </button>
          <button className="primary-button" disabled={saving}>
            {saving ? 'Adicionando…' : 'Adicionar projeto'}
          </button>
        </footer>
      </form>
    </div>
  );
}

function NewWorkspaceDialog({
  projectId,
  onClose,
  onCreated,
}: {
  projectId: string;
  onClose: () => void;
  onCreated: (workspace: Workspace) => void;
}) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const created = await createWorkspace(projectId, name.trim());
      onCreated(created);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Falha ao criar workspace.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="dialog-card" onSubmit={submit} onMouseDown={(e) => e.stopPropagation()}>
        <header>
          <div>
            <span className="ide-label">WORKSPACE</span>
            <h2 className="text-base font-semibold text-foreground">Criar novo workspace</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose}>
            <X className="size-4" />
          </button>
        </header>
        <label>
          Nome do workspace
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex: Desenvolvimento de API, Refatoração, etc."
            autoFocus
            required
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <footer>
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancelar
          </button>
          <button className="primary-button" disabled={saving || !name.trim()}>
            {saving ? 'Criando…' : 'Criar workspace'}
          </button>
        </footer>
      </form>
    </div>
  );
}
