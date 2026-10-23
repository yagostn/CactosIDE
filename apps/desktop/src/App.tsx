import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addEdge,
  Background,
  Controls,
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
  Bug,
  Check,
  ChevronRight,
  Command,
  FolderOpen,
  History,
  LayoutGrid,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Plus,
  Search,
  Settings,
  Square,
  SquareTerminal,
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
  touchProject,
} from './lib/runtime';
import { useIdeStore } from './stores/ide-store';

export type ViewMode = 'home' | 'canvas' | 'console' | 'chat';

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
  const [nodes, setNodes, onNodesChangeState] = useNodesState(LOVABLE_INITIAL_NODES);
  const [edges, setEdges, onEdgesChangeState] = useEdgesState(LOVABLE_INITIAL_EDGES);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const [workspaceOptions, setWorkspaceOptions] = useState<Workspace[]>(DEMO_WORKSPACES);
  const [activeTool, setActiveTool] = useState<RightTool>('agents');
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
        title,
        kind,
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
        width: 380,
        height: 280,
        data: (existing?.data as Record<string, unknown>) ?? {},
      });
    },
    [activeWorkspace, nodes],
  );

  const handleApplyTemplate = useCallback(
    (template: TemplatePreset) => {
      let presetNodes: Node[] = [];
      let presetEdges: Edge[] = [];

      switch (template) {
        case 'fullstack':
        default:
          presetNodes = LOVABLE_INITIAL_NODES;
          presetEdges = LOVABLE_INITIAL_EDGES;
          break;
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
      setViewMode('canvas');
    },
    [removeNode, setEdges, setNodes],
  );

  const activateProject = useCallback(
    async (project: Project) => {
      setActiveProject(project);
      await touchProject(project.id);
      const loaded = await listWorkspaces(project.id);
      const availableWorkspaces = loaded.length > 0 ? loaded : DEMO_WORKSPACES;
      setWorkspaceOptions(availableWorkspaces);
      const chosen = availableWorkspaces[0] ?? null;
      setActiveWorkspace(chosen);
      if (chosen && loaded.length > 0) {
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
        const effectiveProjects = list.length > 0 ? list : DEMO_PROJECTS;
        setProjects(effectiveProjects);
        const defaultProj = effectiveProjects[0];
        setActiveProject(defaultProj);
        setWorkspaceOptions(DEMO_WORKSPACES);
        setActiveWorkspace(DEMO_WORKSPACES[0]);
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
      {/* 1. HEADER (44px, matching Lovable 100%) */}
      <header className="chrome-glass relative z-20 flex h-11 shrink-0 items-center gap-2 border-b border-border px-2">
        {/* Toggle sidebar */}
        <button
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          aria-label="Alternar sidebar"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-hover hover:text-foreground active:scale-95 cursor-pointer disabled:pointer-events-none disabled:opacity-35"
        >
          <PanelLeft className="size-4" />
        </button>

        {/* Logo / Brand */}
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
          <span className="truncate">{activeProject?.name ?? 'Sistema Financeiro'}</span>
          <ChevronRight className="size-3 text-faint" />
          <span className="truncate text-foreground">
            {activeWorkspace?.name ?? 'Desenvolvimento de API'}
          </span>
          <span className="ml-2 hidden items-center gap-1 text-[10.5px] text-faint md:flex">
            <Check className="size-3 text-ok" />
            Salvo localmente
          </span>
        </div>

        {/* Header Right Actions */}
        <div className="ml-auto flex items-center gap-1">
          {/* Segmented View Switcher: Canvas | Console | Chat */}
          <div
            role="group"
            aria-label="Modo de visualização"
            className="mr-2 flex h-8 items-center gap-0.5 rounded-lg border border-border bg-background/50 p-0.5 text-[11.5px]"
          >
            <button
              onClick={() => setViewMode('canvas')}
              title="Modo Canvas"
              className={`flex h-full items-center gap-1.5 rounded-md px-2.5 transition-all duration-150 cursor-pointer ${
                viewMode === 'canvas'
                  ? 'seg-active text-foreground'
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
                  ? 'seg-active text-foreground'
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
                  ? 'seg-active text-foreground'
                  : 'text-faint hover:text-foreground'
              }`}
            >
              <MessageSquare className="size-3.5" />
              Chat
            </button>
          </div>

          {/* Local Demo Pill */}
          <span
            className="mr-2 hidden items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[10px] text-faint lg:flex"
            title="Tudo é simulado"
          >
            <span className="size-1.5 rounded-full bg-ok" />
            Demo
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
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
            >
              <Pause className="size-3.5" />
            </button>
            <button
              disabled={!isRunning}
              onClick={() => setIsRunning(false)}
              aria-label="Parar"
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
            >
              <Square className="size-3.5" />
            </button>
            <button
              aria-label="Simular erro"
              onClick={() => {
                setActiveTool('agents');
                setRightPanelOpen(true);
              }}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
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
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
          >
            <History className="size-3.5" />
          </button>

          {/* Command Palette */}
          <button
            aria-label="Command Palette (Ctrl+K)"
            onClick={() => setCommandOpen(true)}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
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
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
          >
            <Settings className="size-3.5" />
          </button>

          {/* Right Panel Toggle */}
          <button
            onClick={() => setRightPanelOpen(!rightPanelOpen)}
            aria-label="Alternar painel direito"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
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
          projects={projects.length > 0 ? projects : DEMO_PROJECTS}
          activeProject={activeProject ?? DEMO_PROJECTS[0]}
          onProjectSelect={(proj) => {
            void activateProject(proj);
            setViewMode('canvas');
          }}
          workspaces={workspaceOptions}
          activeWorkspace={activeWorkspace ?? DEMO_WORKSPACES[0]}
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
            projects={projects.length > 0 ? projects : DEMO_PROJECTS}
            workspaces={workspaceOptions}
            activeProject={activeProject ?? DEMO_PROJECTS[0]}
            onSelectWorkspace={(ws, proj) => {
              setActiveProject(proj);
              setActiveWorkspace(ws);
              setViewMode('canvas');
            }}
            onOpenNewProject={() => setNewProjectOpen(true)}
            onApplyTemplate={handleApplyTemplate}
          />
        ) : (
          <main className="relative min-w-0 flex-1 overflow-hidden bg-background">
            {/* React Flow Workspace */}
            <div className="relative h-full w-full">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                onNodeDragStop={onNodeDragStop}
                nodeTypes={nodeTypes}
                defaultViewport={{ x: -100, y: -40, zoom: 0.68 }}
                minZoom={0.2}
                maxZoom={2}
                defaultEdgeOptions={{ animated: true }}
              >
                <Background gap={18} size={1} color="oklch(30% .01 260)" />
                <Controls showInteractive={false} position="bottom-left" />
              </ReactFlow>
            </div>
          </main>
        )}

        {/* Right Panel */}
        <RightPanel
          open={rightPanelOpen}
          onClose={() => setRightPanelOpen(false)}
          project={activeProject ?? DEMO_PROJECTS[0]}
          workspace={activeWorkspace ?? DEMO_WORKSPACES[0]}
          activeTool={activeTool}
          onToolChange={setActiveTool}
        />
      </div>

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
                  setViewMode('home');
                  setCommandOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
              >
                <LayoutGrid className="size-3.5" />
                <span>Ir para Início & Templates</span>
              </button>
              <button
                onClick={() => {
                  setViewMode('canvas');
                  setCommandOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground cursor-pointer"
              >
                <LayoutGrid className="size-3.5" />
                <span>Alternar para Modo Canvas</span>
              </button>
              <button
                onClick={() => {
                  setActiveTool('agents');
                  setRightPanelOpen(true);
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
                <input
                  name="ppath"
                  required
                  placeholder="~/Developer/meu-projeto"
                  className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground outline-none focus:border-primary"
                />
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
    </div>
  );
}
