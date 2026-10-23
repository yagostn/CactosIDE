import { useCallback, useEffect, useMemo, useState } from 'react';
import { addEdge, Background, Controls, MiniMap, Panel, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node, type OnNodeDrag } from '@xyflow/react';
import { Command, FolderOpen, Maximize2, PanelRight, Plus, Search, Sparkles, TerminalSquare, X } from 'lucide-react';
import type { Project, WorkspacePanel } from '@workflow-ide/shared-types';
import { CanvasNode } from './components/CanvasNode';
import { RightPanel } from './components/RightPanel';
import { Sidebar } from './components/Sidebar';
import { createProject, initializeRuntime, listProjects, listWorkspaces, loadWorkspacePanels, saveWorkspacePanel } from './lib/runtime';
import { useIdeStore } from './stores/ide-store';

const initialNodes: Node[] = [
  { id: 'agent-codex', type: 'canvas', position: { x: 120, y: 120 }, style: { width: 360, height: 250 }, data: { kind: 'agent', title: 'Codex · Implementação', description: 'Sessão pronta para trabalhar no workspace local.', meta: 'Codex · local' } },
  { id: 'agent-review', type: 'canvas', position: { x: 560, y: 420 }, style: { width: 340, height: 220 }, data: { kind: 'agent', title: 'Revisão técnica', description: 'Aguardando uma tarefa ou solicitação de revisão.', meta: 'Collaborative mode' } },
  { id: 'terminal-main', type: 'canvas', position: { x: 650, y: 100 }, style: { width: 330, height: 190 }, data: { kind: 'terminal', title: 'Terminal · workspace', description: 'Nenhum processo em execução.', meta: 'zsh · local' } },
  { id: 'note-plan', type: 'canvas', position: { x: 150, y: 480 }, style: { width: 320, height: 180 }, data: { kind: 'note', title: 'Plano de fundação', description: 'Definir shell, canvas, persistência e contratos.', meta: 'Markdown' } },
];

const initialEdges: Edge[] = [{ id: 'edge-plan-codex', source: 'note-plan', target: 'agent-codex', label: 'contexto' }];

export function App() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const [ready, setReady] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const setProjects = useIdeStore((state) => state.setProjects);
  const projects = useIdeStore((state) => state.projects);
  const activeProject = useIdeStore((state) => state.activeProject);
  const setActiveProject = useIdeStore((state) => state.setActiveProject);
  const activeWorkspace = useIdeStore((state) => state.activeWorkspace);
  const setActiveWorkspace = useIdeStore((state) => state.setActiveWorkspace);

  useEffect(() => {
    const bootstrap = async () => {
      await initializeRuntime();
      const items = await listProjects();
      setProjects(items);
      const project = items[0] ?? null;
      setActiveProject(project);
      if (project) {
        const workspaces = await listWorkspaces(project.id);
        const workspace = workspaces[0] ?? null;
        setActiveWorkspace(workspace);
        if (workspace) {
          const persistedPanels = await loadWorkspacePanels(workspace.id);
          if (persistedPanels.length > 0) setNodes(persistedPanels.map(panelToNode));
        }
      }
    };
    void bootstrap().finally(() => setReady(true));
  }, [setActiveProject, setActiveWorkspace, setNodes, setProjects]);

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
    setNodes((current) => [...current, { id, type: 'canvas', position: { x: 240 + current.length * 24, y: 180 + current.length * 20 }, style: { width: 330, height: 210 }, data: { kind, title: `${kind} · novo painel`, description: 'Painel adicionado ao workspace.', meta: 'Local' } }]);
  };

  return <div className="app-shell">
    <Sidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed((value) => !value)} />
    <main className="main-area">
      <header className="topbar"><div className="breadcrumb"><span className="breadcrumb-muted">Workspace</span><span>/</span><strong>{activeProject?.name ?? 'Fundação'}</strong><span className="branch-chip">main</span></div><div className="topbar-actions"><button className="search-button" onClick={() => setCommandOpen(true)}><Search size={15} />Buscar em tudo <kbd>⌘K</kbd></button><button className="icon-button" title="Abrir projeto"><FolderOpen size={16} /></button><button className="icon-button" title="Painel direito" onClick={() => setRightPanelOpen((open) => !open)}><PanelRight size={16} /></button><div className="avatar">YG</div></div></header>
      <div className="workspace-toolbar"><div><span className="eyebrow">WORKSPACE</span><h1>Fundação do produto</h1></div><div className="toolbar-actions"><button className="secondary-button" onClick={() => setNewProjectOpen(true)}><Plus size={15} />Novo projeto</button><button className="primary-button" onClick={() => addPanel('agent')}><Sparkles size={15} />Adicionar painel</button><button className="icon-button"><Maximize2 size={15} /></button></div></div>
      <section className="canvas-wrap"><ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onNodeDragStop={onNodeDragStop} fitView minZoom={0.35} maxZoom={1.5} colorMode="dark"><Background color="#272c33" gap={24} size={1} /><Controls showInteractive={false} /><MiniMap pannable zoomable nodeColor={(node) => node.data.kind === 'agent' ? '#51c98a' : '#4a90e2'} /><Panel position="bottom-left" className="canvas-hint"><span className="status-dot green" />Arraste para organizar · conecte painéis para compartilhar contexto</Panel></ReactFlow></section>
      <footer className="statusbar"><span><span className={`status-dot ${ready ? 'green' : 'amber'}`} />{ready ? 'Pronto' : 'Inicializando runtime'}</span><span className="status-separator" /><span>Projeto local</span><span className="status-separator" /><span><TerminalSquare size={13} /> 3 terminais</span><span className="status-separator" /><span><Sparkles size={13} /> 2 agentes</span><span className="status-spacer" /><span>UTF-8</span><span>Ln 1, Col 1</span></footer>
    </main>
    <RightPanel open={rightPanelOpen} onClose={() => setRightPanelOpen(false)} />
    {commandOpen && <div className="modal-backdrop" onMouseDown={() => setCommandOpen(false)}><div className="command-dialog" onMouseDown={(event) => event.stopPropagation()}><div className="command-input"><Command size={16} /><input autoFocus placeholder="Buscar comandos, arquivos e projetos" onKeyDown={(event) => { if (event.key === 'Escape') setCommandOpen(false); }} /><kbd>ESC</kbd></div><div className="command-list"><button onClick={() => { addPanel('agent'); setCommandOpen(false); }}><Sparkles size={15} />Adicionar agente<span>↵</span></button><button onClick={() => { addPanel('terminal'); setCommandOpen(false); }}><TerminalSquare size={15} />Abrir terminal<span>↵</span></button><button onClick={() => { setNewProjectOpen(true); setCommandOpen(false); }}><Plus size={15} />Criar projeto<span>↵</span></button></div></div></div>}
    {newProjectOpen && <NewProjectDialog onClose={() => setNewProjectOpen(false)} onCreated={(project) => { setProjects([...projects, project]); setActiveProject(project); setNewProjectOpen(false); }} />}
  </div>;
}

function panelToNode(panel: WorkspacePanel): Node {
  return {
    id: panel.id,
    type: 'canvas',
    position: { x: panel.x, y: panel.y },
    style: { width: panel.width, height: panel.height },
    data: { ...panel.data, kind: panel.kind, title: panel.title },
  };
}

function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (project: Project) => void }) {
  const [name, setName] = useState('Meu projeto');
  const [path, setPath] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent) => { event.preventDefault(); setSaving(true); try { onCreated(await createProject(name, path || name)); } finally { setSaving(false); } };
  return <div className="modal-backdrop" onMouseDown={onClose}><form className="dialog-card" onSubmit={submit} onMouseDown={(event) => event.stopPropagation()}><header><div><span className="eyebrow">PROJETO</span><h2>Criar projeto</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={16} /></button></header><label>Nome<input value={name} onChange={(event) => setName(event.target.value)} required /></label><label>Diretório local<input value={path} onChange={(event) => setPath(event.target.value)} placeholder="/caminho/do/projeto" /></label><p className="dialog-help">O diretório será validado pelo backend quando a shell Tauri estiver ativa.</p><footer><button type="button" className="secondary-button" onClick={onClose}>Cancelar</button><button className="primary-button" disabled={saving}>{saving ? 'Criando…' : 'Criar projeto'}</button></footer></form></div>;
}
