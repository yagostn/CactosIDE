import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  Panel,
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
  Bug,
  Command,
  FolderOpen,
  GitBranch,
  History,
  LayoutGrid,
  PanelRight,
  Play,
  Plus,
  Redo2,
  Search,
  Settings2,
  Sparkles,
  TerminalSquare,
  Undo2,
  X,
  Bot,
  FileCode2,
  Globe2,
  NotebookPen,
  ListTodo,
} from 'lucide-react';
import type { PanelKind, Project, Workspace, WorkspaceConnection, WorkspacePanel } from '@workflow-ide/shared-types';
import { CanvasNode } from './components/CanvasNode';
import { RightPanel, type RightTool } from './components/RightPanel';
import { Sidebar } from './components/Sidebar';
import {
  createProject,
  createWorkspace,
  deleteWorkspaceConnection,
  deleteWorkspacePanel,
  initializeRuntime,
  listAgentSessions,
  listProjects,
  listWorkspaces,
  loadWorkspaceConnections,
  loadWorkspacePanels,
  saveWorkspaceConnection,
  saveWorkspacePanel,
  searchProject,
  selectDirectory,
  touchProject,
  unwatchProjectFiles,
  watchProjectFiles,
  type SearchResult,
} from './lib/runtime';
import { useIdeStore } from './stores/ide-store';

const initialNodes: Node[] = [
  { id: 'note-plan', type: 'canvas', position: { x: 60, y: 270 }, style: { width: 170, height: 112 }, data: { kind: 'note', title: 'Sistema de Ponto', description: 'Contexto e requisitos do projeto.', meta: 'Projeto' } },
  { id: 'agent-codex', type: 'canvas', position: { x: 350, y: 245 }, style: { width: 210, height: 150 }, data: { kind: 'agent', title: 'Claude Agente A', description: 'Plano para implementação e integração.', meta: 'Progresso · desenvolvimento' } },
  { id: 'agent-review', type: 'canvas', position: { x: 720, y: 270 }, style: { width: 190, height: 124 }, data: { kind: 'agent', title: 'Codex Backend B', description: 'Camada backend conectada ao contexto.', meta: 'Progresso · backend' } },
  { id: 'terminal-main', type: 'canvas', position: { x: 1010, y: 220 }, style: { width: 230, height: 145 }, data: { kind: 'terminal', title: 'Terminal Testes', description: '$ pnpm test\nPASS 7 testes', meta: 'zsh · local' } },
];

const initialEdges: Edge[] = [{ id: 'edge-plan-codex', source: 'note-plan', target: 'agent-codex', label: 'contexto', animated: true }];

export function App() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [nodes, setNodes, onNodesChangeState] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChangeState] = useEdgesState(initialEdges);
  const [ready, setReady] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [workspaceOptions, setWorkspaceOptions] = useState<Workspace[]>([]);
  const [activeTool, setActiveTool] = useState<RightTool>('overview');
  const [runningAgentsCount, setRunningAgentsCount] = useState(0);

  const setProjects = useIdeStore((state) => state.setProjects);
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);
  const setActiveProject = useIdeStore((state) => state.setActiveProject);
  const activeWorkspace = useIdeStore((state) => state.activeWorkspace);
  const setActiveWorkspace = useIdeStore((state) => state.setActiveWorkspace);

  const removeNode = useCallback((nodeId: string) => {
    setNodes((current) => current.filter((n) => n.id !== nodeId));
    setEdges((current) => current.filter((e) => e.source !== nodeId && e.target !== nodeId));
    void deleteWorkspacePanel(nodeId);
  }, [setEdges, setNodes]);

  const onNodesChange = useCallback((changes: NodeChange<Node>[]) => {
    onNodesChangeState(changes);
    for (const change of changes) {
      if (change.type === 'remove') {
        void deleteWorkspacePanel(change.id);
      }
    }
  }, [onNodesChangeState]);

  const onEdgesChange = useCallback((changes: EdgeChange<Edge>[]) => {
    onEdgesChangeState(changes);
    for (const change of changes) {
      if (change.type === 'remove') {
        void deleteWorkspaceConnection(change.id);
      }
    }
  }, [onEdgesChangeState]);

  const activateWorkspace = useCallback(async (workspace: Workspace) => {
    setActiveWorkspace(workspace);
    try {
      const [persistedPanels, persistedConnections] = await Promise.all([
        loadWorkspacePanels(workspace.id),
        loadWorkspaceConnections(workspace.id),
      ]);
      if (persistedPanels.length > 0) {
        setNodes(persistedPanels.map((p) => panelToNode(p, removeNode)));
      } else {
        setNodes(initialNodes.map((n) => ({
          ...n,
          data: { ...n.data, onDelete: removeNode },
        })));
      }

      if (persistedConnections.length > 0) {
        setEdges(persistedConnections.map((c) => ({
          id: c.id,
          source: c.sourcePanelId,
          target: c.targetPanelId,
          label: c.label ?? undefined,
          animated: true,
        })));
      } else {
        setEdges(initialEdges);
      }
    } catch {
      setNodes(initialNodes);
      setEdges(initialEdges);
    }
  }, [removeNode, setActiveWorkspace, setEdges, setNodes]);

  const activateProject = useCallback(async (project: Project | null) => {
    setActiveProject(project);
    if (!project) {
      setWorkspaceOptions([]);
      setActiveWorkspace(null);
      setNodes(initialNodes);
      setEdges(initialEdges);
      return;
    }
    await touchProject(project.id);
    const workspaces = await listWorkspaces(project.id);
    const workspace = workspaces[0] ?? (await createWorkspace(project.id, 'Principal'));
    setWorkspaceOptions(workspaces.length > 0 ? workspaces : [workspace]);
    await activateWorkspace(workspace);
  }, [activateWorkspace, setActiveProject, setActiveWorkspace, setEdges, setNodes]);

  useEffect(() => {
    const bootstrap = async () => {
      await initializeRuntime();
      const items = await listProjects();
      setProjects(items);
      await activateProject(items[0] ?? null);
    };
    void bootstrap()
      .catch((error: unknown) => console.error('Falha ao inicializar Workflow IDE', error))
      .finally(() => setReady(true));
  }, [activateProject, setProjects]);

  useEffect(() => {
    if (!activeProject) {
      setRunningAgentsCount(0);
      return;
    }
    void listAgentSessions(activeProject.path).then((sessions) => {
      setRunningAgentsCount(sessions.filter((s) => s.status === 'running').length);
    }).catch(() => setRunningAgentsCount(0));
  }, [activeProject, activeTool]);

  useEffect(() => {
    if (!activeProject) return;
    void watchProjectFiles(activeProject.path).catch((error: unknown) =>
      console.error('Falha ao iniciar file watcher', error)
    );
    return () => {
      void unwatchProjectFiles(activeProject.path);
    };
  }, [activeProject?.id, activeProject?.path]);

  useEffect(() => {
    const query = commandQuery.trim();
    if (!commandOpen || !activeProject || query.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchProject(activeProject.path, query)
        .then((results) => {
          if (!cancelled) setSearchResults(results);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeProject?.path, commandOpen, commandQuery]);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const nodeTypes = useMemo(() => ({ canvas: CanvasNode }), []);

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const connectionId = `conn-${Date.now()}`;
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            id: connectionId,
            animated: true,
          },
          current
        )
      );
      if (activeWorkspace) {
        const payload: WorkspaceConnection = {
          id: connectionId,
          workspaceId: activeWorkspace.id,
          sourcePanelId: connection.source,
          targetPanelId: connection.target,
        };
        void saveWorkspaceConnection(payload);
      }
    },
    [activeWorkspace, setEdges]
  );

  const onNodeDragStop: OnNodeDrag = useCallback(
    (_event, node) => {
      if (!activeWorkspace) return;
      const panel: WorkspacePanel = {
        id: node.id,
        workspaceId: activeWorkspace.id,
        kind: (node.data.kind as WorkspacePanel['kind']) ?? 'note',
        title: String(node.data.title ?? 'Painel'),
        x: node.position.x,
        y: node.position.y,
        width: Number(node.style?.width ?? 210),
        height: Number(node.style?.height ?? 145),
        data: node.data as Record<string, unknown>,
      };
      void saveWorkspacePanel(panel);
    },
    [activeWorkspace]
  );

  const addPanel = useCallback(
    (kind: PanelKind, title?: string, description?: string, meta?: string) => {
      if (!activeWorkspace) return;
      const id = `${kind}-${crypto.randomUUID().slice(0, 8)}`;
      const nodeTitle = title ?? `${kind} · novo painel`;
      const nodeDesc = description ?? 'Painel adicionado ao workspace.';
      const nodeMeta = meta ?? 'Local';
      const position = {
        x: 140 + (nodes.length % 5) * 45,
        y: 120 + (nodes.length % 5) * 35,
      };

      const panel: WorkspacePanel = {
        id,
        workspaceId: activeWorkspace.id,
        kind,
        title: nodeTitle,
        x: position.x,
        y: position.y,
        width: 210,
        height: 145,
        data: { kind, title: nodeTitle, description: nodeDesc, meta: nodeMeta },
      };

      void saveWorkspacePanel(panel);
      setNodes((current) => [
        ...current,
        {
          id,
          type: 'canvas',
          position,
          style: { width: 210, height: 145 },
          data: {
            kind,
            title: nodeTitle,
            description: nodeDesc,
            meta: nodeMeta,
            onDelete: removeNode,
          },
        },
      ]);
      setAddMenuOpen(false);
    },
    [activeWorkspace, nodes.length, removeNode, setNodes]
  );

  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      const kind = (node.data?.kind as PanelKind) ?? 'note';
      const toolMap: Record<PanelKind, RightTool> = {
        agent: 'agents',
        terminal: 'terminal',
        editor: 'editor',
        git: 'git',
        note: 'notes',
        tasks: 'tasks',
        browser: 'browser',
      };
      setActiveTool(toolMap[kind] ?? 'overview');
      setRightPanelOpen(true);
    },
    []
  );

  const autoLayoutNodes = useCallback(() => {
    if (!activeWorkspace || nodes.length === 0) return;
    const cols = Math.max(2, Math.ceil(Math.sqrt(nodes.length)));
    const colWidth = 260;
    const rowHeight = 180;
    const updated = nodes.map((node, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const position = { x: 70 + col * colWidth, y: 90 + row * rowHeight };
      const panel: WorkspacePanel = {
        id: node.id,
        workspaceId: activeWorkspace.id,
        kind: (node.data.kind as PanelKind) ?? 'note',
        title: String(node.data.title ?? 'Painel'),
        x: position.x,
        y: position.y,
        width: Number(node.style?.width ?? 210),
        height: Number(node.style?.height ?? 145),
        data: node.data as Record<string, unknown>,
      };
      void saveWorkspacePanel(panel);
      return { ...node, position };
    });
    setNodes(updated);
  }, [activeWorkspace, nodes, setNodes]);

  const openSearchResult = (result: SearchResult) => {
    window.dispatchEvent(
      new CustomEvent('workflow-ide:open-file', { detail: { path: result.path } })
    );
    setActiveTool('editor');
    setRightPanelOpen(true);
    setCommandOpen(false);
    setCommandQuery('');
  };

  const handleCreatedWorkspace = (workspace: Workspace) => {
    setWorkspaceOptions((prev) => [...prev, workspace]);
    void activateWorkspace(workspace);
    setNewWorkspaceOpen(false);
  };

  return (
    <div className={`app-shell ${rightPanelOpen ? 'panel-visible' : ''}`}>
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed((value) => !value)}
        onProjectSelect={(project) => void activateProject(project)}
        workspaces={workspaceOptions}
        activeWorkspace={activeWorkspace}
        onWorkspaceSelect={(workspace) => void activateWorkspace(workspace)}
        onCreateWorkspace={() => setNewWorkspaceOpen(true)}
        onOpenNewProject={() => setNewProjectOpen(true)}
        onOpenCommandPalette={() => setCommandOpen(true)}
        onOpenTool={(tool) => {
          setActiveTool(tool);
          setRightPanelOpen(true);
        }}
        runningAgentsCount={runningAgentsCount}
      />
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <strong>{activeProject?.name ?? 'Workflow IDE'}</strong>
            <span className="breadcrumb-muted">›</span>
            <strong>{activeWorkspace?.name ?? 'Principal'}</strong>
            <span className="save-state">✓ Salvo localmente</span>
          </div>
          <div className="topbar-actions">
            <div className="view-tabs">
              <button className="active">Canvas</button>
              <button
                onClick={() => {
                  setActiveTool('terminal');
                  setRightPanelOpen(true);
                }}
              >
                Console
              </button>
              <button
                onClick={() => {
                  setActiveTool('agents');
                  setRightPanelOpen(true);
                }}
              >
                Chat
              </button>
            </div>
            <span className="demo-chip">
              <span className="status-dot green" />
              Local
            </span>
            <button
              className="run-button"
              onClick={() => {
                setActiveTool('processes');
                setRightPanelOpen(true);
              }}
              title="Abrir gerenciador de processos e servidores"
            >
              <Play size={13} fill="currentColor" />
              Executar
            </button>
            <button
              className="icon-button"
              onClick={() => {
                setActiveTool('terminal');
                setRightPanelOpen(true);
              }}
              title="Abrir terminal de depuração"
            >
              <Bug size={15} />
            </button>
            <button
              className="icon-button"
              onClick={() => {
                setActiveTool('git');
                setRightPanelOpen(true);
              }}
              title="Histórico de commits Git"
            >
              <History size={15} />
            </button>
            <button
              className="icon-button"
              onClick={() => {
                setActiveTool('agents');
                setRightPanelOpen(true);
              }}
              title="Configurações e permissões"
            >
              <Settings2 size={15} />
            </button>
            <button
              className="icon-button"
              title="Alternar painel lateral"
              onClick={() => setRightPanelOpen((open) => !open)}
            >
              <PanelRight size={16} />
            </button>
          </div>
        </header>

        <div className="canvas-toolbar" style={{ position: 'relative' }}>
          <button
            className="toolbar-square"
            onClick={() => setAddMenuOpen((prev) => !prev)}
            title="Adicionar nó ao canvas"
          >
            <Plus size={16} />
          </button>

          {addMenuOpen && (
            <div
              style={{
                position: 'absolute',
                top: '42px',
                left: '12px',
                background: '#242424',
                border: '1px solid #424242',
                borderRadius: '6px',
                boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                zIndex: 9999,
                display: 'flex',
                flexDirection: 'column',
                minWidth: '160px',
                padding: '4px',
              }}
              onMouseLeave={() => setAddMenuOpen(false)}
            >
              <button
                className="secondary-button"
                style={{ justifyContent: 'flex-start', gap: '8px', border: 0, padding: '7px 10px', fontSize: '11px' }}
                onClick={() => addPanel('agent')}
              >
                <Bot size={14} color="#51c98a" /> Agente
              </button>
              <button
                className="secondary-button"
                style={{ justifyContent: 'flex-start', gap: '8px', border: 0, padding: '7px 10px', fontSize: '11px' }}
                onClick={() => addPanel('terminal')}
              >
                <TerminalSquare size={14} color="#f59e0b" /> Terminal
              </button>
              <button
                className="secondary-button"
                style={{ justifyContent: 'flex-start', gap: '8px', border: 0, padding: '7px 10px', fontSize: '11px' }}
                onClick={() => addPanel('editor')}
              >
                <FileCode2 size={14} color="#3b82f6" /> Editor de Código
              </button>
              <button
                className="secondary-button"
                style={{ justifyContent: 'flex-start', gap: '8px', border: 0, padding: '7px 10px', fontSize: '11px' }}
                onClick={() => addPanel('git')}
              >
                <GitBranch size={14} color="#a855f7" /> Git & Branches
              </button>
              <button
                className="secondary-button"
                style={{ justifyContent: 'flex-start', gap: '8px', border: 0, padding: '7px 10px', fontSize: '11px' }}
                onClick={() => addPanel('note')}
              >
                <NotebookPen size={14} color="#eab308" /> Nota Técnica
              </button>
              <button
                className="secondary-button"
                style={{ justifyContent: 'flex-start', gap: '8px', border: 0, padding: '7px 10px', fontSize: '11px' }}
                onClick={() => addPanel('tasks')}
              >
                <ListTodo size={14} color="#ec4899" /> Tarefas
              </button>
              <button
                className="secondary-button"
                style={{ justifyContent: 'flex-start', gap: '8px', border: 0, padding: '7px 10px', fontSize: '11px' }}
                onClick={() => addPanel('browser')}
              >
                <Globe2 size={14} color="#06b6d4" /> Navegador Local
              </button>
            </div>
          )}

          <button
            className="toolbar-icon"
            onClick={() => setNodes(initialNodes.map((n) => ({ ...n, data: { ...n.data, onDelete: removeNode } })))}
            title="Restaurar layout inicial"
          >
            <Undo2 size={14} />
          </button>
          <button className="toolbar-icon" title="Refazer" disabled style={{ opacity: 0.4 }}>
            <Redo2 size={14} />
          </button>
          <button
            className="layouts-button"
            onClick={autoLayoutNodes}
            title="Auto-organizar nós no grid espacial"
          >
            <LayoutGrid size={14} />
            Auto-layout
          </button>

          <span className="canvas-toolbar-spacer" />

          {workspaceOptions.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <select
                className="workspace-select"
                value={activeWorkspace?.id ?? ''}
                onChange={(event) => {
                  if (event.target.value === '__new__') {
                    setNewWorkspaceOpen(true);
                  } else {
                    const workspace = workspaceOptions.find((item) => item.id === event.target.value);
                    if (workspace) void activateWorkspace(workspace);
                  }
                }}
                aria-label="Selecionar workspace"
              >
                {workspaceOptions.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
                <option value="__new__">+ Novo Workspace...</option>
              </select>
            </div>
          )}
        </div>

        <section className="canvas-wrap">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={handleNodeClick}
            fitView
            minZoom={0.3}
            maxZoom={1.5}
            colorMode="dark"
          >
            <Background color="#272c33" gap={24} size={1} />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              nodeColor={(node) =>
                node.data.kind === 'agent'
                  ? '#51c98a'
                  : node.data.kind === 'terminal'
                  ? '#f59e0b'
                  : node.data.kind === 'editor'
                  ? '#3b82f6'
                  : node.data.kind === 'tasks'
                  ? '#ec4899'
                  : node.data.kind === 'browser'
                  ? '#06b6d4'
                  : '#eab308'
              }
            />
            <Panel position="bottom-left" className="canvas-hint">
              <span className="status-dot green" />
              Clique em qualquer nó para abrir sua ferramenta correspondente no painel direito.
            </Panel>
          </ReactFlow>
        </section>

        <footer className="statusbar">
          <span>
            <GitBranch size={12} />
            main
          </span>
          <span>━ Local</span>
          <span>
            {nodes.length} nós · {edges.length} conexões
          </span>
          <span>✸ {ready ? 'pronto' : 'inicializando'}</span>
          <span className="status-spacer" />
          <span>Ctrl+K comandos · Clique no nó para interagir</span>
        </footer>
      </main>

      <RightPanel
        open={rightPanelOpen}
        onClose={() => setRightPanelOpen(false)}
        project={activeProject}
        workspace={activeWorkspace}
        activeTool={activeTool}
        onToolChange={(tool) => {
          setActiveTool(tool);
          setRightPanelOpen(true);
        }}
        onAddNodeToCanvas={addPanel}
      />

      {commandOpen && (
        <div className="modal-backdrop" onMouseDown={() => setCommandOpen(false)}>
          <div className="command-dialog" onMouseDown={(event) => event.stopPropagation()}>
            <div className="command-input">
              <Command size={16} />
              <input
                autoFocus
                value={commandQuery}
                onChange={(event) => setCommandQuery(event.target.value)}
                placeholder="Buscar comandos, arquivos e projetos"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setCommandOpen(false);
                    setCommandQuery('');
                  }
                }}
              />
              <kbd>ESC</kbd>
            </div>
            <div className="command-list">
              <button
                onClick={() => {
                  addPanel('agent');
                  setCommandOpen(false);
                }}
              >
                <Sparkles size={15} />
                Adicionar agente<span>↵</span>
              </button>
              <button
                onClick={() => {
                  addPanel('terminal');
                  setCommandOpen(false);
                }}
              >
                <TerminalSquare size={15} />
                Abrir terminal<span>↵</span>
              </button>
              <button
                onClick={() => {
                  addPanel('editor');
                  setCommandOpen(false);
                }}
              >
                <FileCode2 size={15} />
                Abrir editor de código<span>↵</span>
              </button>
              <button
                onClick={() => {
                  addPanel('note');
                  setCommandOpen(false);
                }}
              >
                <NotebookPen size={15} />
                Criar nota técnica<span>↵</span>
              </button>
              <button
                onClick={() => {
                  addPanel('tasks');
                  setCommandOpen(false);
                }}
              >
                <ListTodo size={15} />
                Abrir lista de tarefas<span>↵</span>
              </button>
              <button
                onClick={() => {
                  setNewWorkspaceOpen(true);
                  setCommandOpen(false);
                }}
              >
                <LayoutGrid size={15} />
                Criar novo workspace<span>↵</span>
              </button>
              <button
                onClick={() => {
                  setNewProjectOpen(true);
                  setCommandOpen(false);
                }}
              >
                <Plus size={15} />
                Criar projeto<span>↵</span>
              </button>
              {commandQuery.trim().length >= 2 && (
                <div className="command-search-results">
                  <div className="section-label">
                    <span>{searching ? 'BUSCANDO…' : `${searchResults.length} RESULTADOS`}</span>
                  </div>
                  {searchResults.map((result) => (
                    <button
                      key={`${result.path}:${result.line}:${result.column}`}
                      onClick={() => openSearchResult(result)}
                    >
                      <Search size={14} />
                      <span className="command-result-location">
                        {result.path}:{result.line}:{result.column}
                      </span>
                      <span className="command-result-preview">{result.preview}</span>
                    </button>
                  ))}
                  {!searching && searchResults.length === 0 && (
                    <p className="empty-panel">Nenhum resultado encontrado.</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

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

function panelToNode(panel: WorkspacePanel, onDelete?: (nodeId: string) => void): Node {
  return {
    id: panel.id,
    type: 'canvas',
    position: { x: panel.x, y: panel.y },
    style: {
      width: Math.min(240, Math.max(170, panel.width)),
      height: Math.min(170, Math.max(110, panel.height)),
    },
    data: {
      ...panel.data,
      kind: panel.kind,
      title: panel.title,
      onDelete,
    },
  };
}

function NewProjectDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (project: Project) => void | Promise<void>;
}) {
  const [name, setName] = useState('Meu projeto');
  const [path, setPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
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
      <form className="dialog-card" onSubmit={submit} onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div>
            <span className="eyebrow">PROJETO</span>
            <h2>Adicionar projeto</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <label>
          Nome
          <input value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label>
          Diretório local
          <div className="path-picker">
            <input value={path} onChange={(event) => setPath(event.target.value)} placeholder="/caminho/do/projeto" required />
            <button type="button" className="secondary-button" onClick={() => void chooseDirectory()}>
              <FolderOpen size={14} />
              Escolher
            </button>
          </div>
        </label>
        {error && <p className="form-error">{error}</p>}
        <p className="dialog-help">O backend valida o diretório antes de registrar o projeto e cria o workspace Principal.</p>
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
            <span className="eyebrow">WORKSPACE</span>
            <h2>Criar novo workspace</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <label>
          Nome do workspace
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex: Refatoração de Auth, Backend API, ..."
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
