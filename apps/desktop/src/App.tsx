import { useCallback, useEffect, useMemo, useState } from 'react';
import { addEdge, Background, Controls, MiniMap, Panel, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node, type OnNodeDrag } from '@xyflow/react';
import { Bug, Command, FolderOpen, GitBranch, History, LayoutGrid, PanelRight, Play, Plus, Redo2, Search, Settings2, Sparkles, Square, TerminalSquare, Undo2, X, ZoomIn } from 'lucide-react';
import type { Project, Workspace, WorkspacePanel } from '@workflow-ide/shared-types';
import { CanvasNode } from './components/CanvasNode';
import { RightPanel, type RightTool } from './components/RightPanel';
import { Sidebar } from './components/Sidebar';
import { createProject, createWorkspace, initializeRuntime, listProjects, listWorkspaces, loadWorkspacePanels, saveWorkspacePanel, searchProject, selectDirectory, touchProject, unwatchProjectFiles, watchProjectFiles, type SearchResult } from './lib/runtime';
import { useIdeStore } from './stores/ide-store';

const initialNodes: Node[] = [
  { id: 'note-plan', type: 'canvas', position: { x: 60, y: 270 }, style: { width: 170, height: 112 }, data: { kind: 'note', title: 'Sistema de Ponto', description: 'Contexto e requisitos do projeto.', meta: 'Projeto' } },
  { id: 'agent-codex', type: 'canvas', position: { x: 350, y: 245 }, style: { width: 210, height: 150 }, data: { kind: 'agent', title: 'Claude Agente A', description: 'Plano para implementação e integração.', meta: 'Progresso · desenvolvimento' } },
  { id: 'agent-review', type: 'canvas', position: { x: 720, y: 270 }, style: { width: 190, height: 124 }, data: { kind: 'agent', title: 'Codex Backend B', description: 'Camada backend conectada ao contexto.', meta: 'Progresso · backend' } },
  { id: 'terminal-main', type: 'canvas', position: { x: 1010, y: 220 }, style: { width: 230, height: 145 }, data: { kind: 'terminal', title: 'Terminal Testes', description: '$ pnpm test\nPASS 7 testes', meta: 'zsh · local' } },
];

const initialEdges: Edge[] = [{ id: 'edge-plan-codex', source: 'note-plan', target: 'agent-codex', label: 'contexto' }];

export function App() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const [ready, setReady] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [workspaceOptions, setWorkspaceOptions] = useState<Workspace[]>([]);
  const [activeTool, setActiveTool] = useState<RightTool>('overview');
  const setProjects = useIdeStore((state) => state.setProjects);
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);
  const setActiveProject = useIdeStore((state) => state.setActiveProject);
  const activeWorkspace = useIdeStore((state) => state.activeWorkspace);
  const setActiveWorkspace = useIdeStore((state) => state.setActiveWorkspace);

  const activateWorkspace = useCallback(async (workspace: Workspace) => {
    setActiveWorkspace(workspace);
    const persistedPanels = await loadWorkspacePanels(workspace.id);
    setNodes(persistedPanels.length > 0 ? persistedPanels.map(panelToNode) : initialNodes);
    setEdges(initialEdges);
  }, [setActiveWorkspace, setEdges, setNodes]);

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
    const workspace = workspaces[0] ?? await createWorkspace(project.id, 'Principal');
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
    void bootstrap().catch((error: unknown) => console.error('Falha ao inicializar Workflow IDE', error)).finally(() => setReady(true));
  }, [activateProject, setProjects]);

  useEffect(() => {
    if (!activeProject) return;
    void watchProjectFiles(activeProject.path).catch((error: unknown) => console.error('Falha ao iniciar file watcher', error));
    return () => { void unwatchProjectFiles(activeProject.path); };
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
      void searchProject(activeProject.path, query).then((results) => {
        if (!cancelled) setSearchResults(results);
      }).catch(() => {
        if (!cancelled) setSearchResults([]);
      }).finally(() => {
        if (!cancelled) setSearching(false);
      });
    }, 180);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [activeProject?.path, commandOpen, commandQuery]);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setCommandOpen((open) => !open); } };
    window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener);
  }, []);

  const nodeTypes = useMemo(() => ({ canvas: CanvasNode }), []);
  const onConnect = useCallback((connection: Connection) => setEdges((current) => addEdge({ ...connection, animated: true }, current)), [setEdges]);
  const onNodeDragStop: OnNodeDrag = useCallback((_event, node) => {
    if (!activeWorkspace) return;
    const panel: WorkspacePanel = { id: node.id, workspaceId: activeWorkspace.id, kind: node.data.kind as WorkspacePanel['kind'], title: String(node.data.title), x: node.position.x, y: node.position.y, width: Number(node.style?.width ?? 360), height: Number(node.style?.height ?? 220), data: node.data as Record<string, unknown> };
    void saveWorkspacePanel(panel);
  }, [activeWorkspace]);

  const addPanel = (kind: WorkspacePanel['kind']) => {
    const id = `${kind}-${crypto.randomUUID().slice(0, 8)}`;
    setNodes((current) => [...current, { id, type: 'canvas', position: { x: 240 + current.length * 24, y: 180 + current.length * 20 }, style: { width: 210, height: 145 }, data: { kind, title: `${kind} · novo painel`, description: 'Painel adicionado ao workspace.', meta: 'Local' } }]);
  };

  const openSearchResult = (result: SearchResult) => {
    window.dispatchEvent(new CustomEvent('workflow-ide:open-file', { detail: { path: result.path } }));
    setActiveTool('editor');
    setRightPanelOpen(true);
    setCommandOpen(false);
    setCommandQuery('');
  };

  return <div className={`app-shell ${rightPanelOpen ? 'panel-visible' : ''}`}>
    <Sidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed((value) => !value)} onProjectSelect={(project) => void activateProject(project)} />
    <main className="main-area">
      <header className="topbar"><div className="breadcrumb"><strong>{activeProject?.name ?? 'Workflow IDE'}</strong><span className="breadcrumb-muted">›</span><strong>{activeWorkspace?.name ?? 'Desenvolvimento de API'}</strong><span className="save-state">✓ Salvo localmente</span></div><div className="topbar-actions"><div className="view-tabs"><button className="active">Canvas</button><button>Console</button><button>Chat</button></div><span className="demo-chip"><span className="status-dot green" />Demo</span><button className="run-button"><Play size={13} fill="currentColor" />Executar</button><button className="icon-button"><Bug size={15} /></button><button className="icon-button"><History size={15} /></button><button className="icon-button"><Settings2 size={15} /></button><button className="icon-button" title="Painel direito" onClick={() => setRightPanelOpen((open) => !open)}><PanelRight size={16} /></button></div></header>
      <div className="canvas-toolbar"><button className="toolbar-square" onClick={() => addPanel('agent')}><Plus size={16} /></button><button className="toolbar-icon"><Undo2 size={14} /></button><button className="toolbar-icon"><Redo2 size={14} /></button><button className="toolbar-icon"><ZoomIn size={14} /></button><button className="toolbar-icon"><Square size={14} /></button><button className="layouts-button"><LayoutGrid size={14} />Layouts</button><span className="canvas-toolbar-spacer" />{workspaceOptions.length > 0 && <select className="workspace-select" value={activeWorkspace?.id ?? ''} onChange={(event) => { const workspace = workspaceOptions.find((item) => item.id === event.target.value); if (workspace) void activateWorkspace(workspace); }} aria-label="Selecionar workspace">{workspaceOptions.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select>}</div>
      <section className="canvas-wrap"><ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onNodeDragStop={onNodeDragStop} fitView minZoom={0.35} maxZoom={1.5} colorMode="dark"><Background color="#272c33" gap={24} size={1} /><Controls showInteractive={false} /><MiniMap pannable zoomable nodeColor={(node) => node.data.kind === 'agent' ? '#51c98a' : '#4a90e2'} /><Panel position="bottom-left" className="canvas-hint"><span className="status-dot green" />Arraste para organizar · conecte painéis para compartilhar contexto</Panel></ReactFlow></section>
      <footer className="statusbar"><span><GitBranch size={12} />main · 3</span><span>⌁ Local</span><span>{nodes.length} nós · {edges.length} conexões</span><span>✹ {ready ? 'ocioso' : 'inicializando'}</span><span className="status-spacer" /><span>Ctrl+K comandos · Tab nós</span></footer>
    </main>
    <RightPanel open={rightPanelOpen} onClose={() => setRightPanelOpen(false)} project={activeProject} workspace={activeWorkspace} activeTool={activeTool} onToolChange={(tool) => { setActiveTool(tool); setRightPanelOpen(true); }} />
    {commandOpen && <div className="modal-backdrop" onMouseDown={() => setCommandOpen(false)}><div className="command-dialog" onMouseDown={(event) => event.stopPropagation()}><div className="command-input"><Command size={16} /><input autoFocus value={commandQuery} onChange={(event) => setCommandQuery(event.target.value)} placeholder="Buscar comandos, arquivos e projetos" onKeyDown={(event) => { if (event.key === 'Escape') { setCommandOpen(false); setCommandQuery(''); } }} /><kbd>ESC</kbd></div><div className="command-list"><button onClick={() => { addPanel('agent'); setCommandOpen(false); }}><Sparkles size={15} />Adicionar agente<span>↵</span></button><button onClick={() => { addPanel('terminal'); setCommandOpen(false); }}><TerminalSquare size={15} />Abrir terminal<span>↵</span></button><button onClick={() => { setNewProjectOpen(true); setCommandOpen(false); }}><Plus size={15} />Criar projeto<span>↵</span></button>{commandQuery.trim().length >= 2 && <div className="command-search-results"><div className="section-label"><span>{searching ? 'BUSCANDO…' : `${searchResults.length} RESULTADOS`}</span></div>{searchResults.map((result) => <button key={`${result.path}:${result.line}:${result.column}`} onClick={() => openSearchResult(result)}><Search size={14} /><span className="command-result-location">{result.path}:{result.line}:{result.column}</span><span className="command-result-preview">{result.preview}</span></button>)}{!searching && searchResults.length === 0 && <p className="empty-panel">Nenhum resultado encontrado.</p>}</div>}</div></div></div>}
    {newProjectOpen && <NewProjectDialog onClose={() => setNewProjectOpen(false)} onCreated={async (project) => { setProjects([...projects, project]); await activateProject(project); setNewProjectOpen(false); }} />}
  </div>;
}

function panelToNode(panel: WorkspacePanel): Node {
  return {
    id: panel.id,
    type: 'canvas',
    position: { x: panel.x, y: panel.y },
    style: { width: Math.min(240, Math.max(170, panel.width)), height: Math.min(170, Math.max(110, panel.height)) },
    data: { ...panel.data, kind: panel.kind, title: panel.title },
  };
}

function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (project: Project) => void | Promise<void> }) {
  const [name, setName] = useState('Meu projeto');
  const [path, setPath] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => { event.preventDefault(); if (!path.trim()) { setError('Escolha um diretório existente para continuar.'); return; } setSaving(true); setError(''); try { await onCreated(await createProject(name, path)); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível criar o projeto.'); } finally { setSaving(false); } };
  const chooseDirectory = async () => { const selected = await selectDirectory(); if (selected) { setPath(selected); setError(''); } };
  return <div className="modal-backdrop" onMouseDown={onClose}><form className="dialog-card" onSubmit={submit} onMouseDown={(event) => event.stopPropagation()}><header><div><span className="eyebrow">PROJETO</span><h2>Adicionar projeto</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={16} /></button></header><label>Nome<input value={name} onChange={(event) => setName(event.target.value)} required /></label><label>Diretório local<div className="path-picker"><input value={path} onChange={(event) => setPath(event.target.value)} placeholder="/caminho/do/projeto" required /><button type="button" className="secondary-button" onClick={() => void chooseDirectory()}><FolderOpen size={14} />Escolher</button></div></label>{error && <p className="form-error">{error}</p>}<p className="dialog-help">O backend valida o diretório antes de registrar o projeto e cria o workspace Principal.</p><footer><button type="button" className="secondary-button" onClick={onClose}>Cancelar</button><button className="primary-button" disabled={saving}>{saving ? 'Adicionando…' : 'Adicionar projeto'}</button></footer></form></div>;
}
