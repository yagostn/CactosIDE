import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Background, BackgroundVariant, MiniMap, NodeToolbar, Panel, Position, ReactFlow, SelectionMode, useReactFlow, type Edge, type Node } from '@xyflow/react';
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, ArrowDownToLine, ArrowUpToLine, Copy, Trash2 } from 'lucide-react';
import type { AgentAdapterInfo, ExternalTask, PanelKind, Project, Workspace } from '@cactos-ide/shared-types';
import { externalTaskSchema } from '@cactos-ide/shared-types';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { EXTERNAL_TASK_DRAG_TYPE, parseExternalTaskDrag } from '../../lib/taskhub-dnd';
import { isTauriRuntime, runtimeErrorMessage, selectFile, terminateTerminal, writeTerminal } from '../../lib/runtime';
import { imagesFromTransfer } from '../../lib/media';
import { agentDisplayName } from '../../lib/agent-meta';
import { formatShortcut, isMac } from '../../lib/platform';
import { loadPreferences, STORAGE_KEY as PREFERENCES_KEY } from '../settings/preferences';
import { askConfirm } from '../shared/dialogs';
import { IconButton } from '../shared/IconButton';
import { AgentPickerDialog } from './AgentPickerDialog';
import { type AddItemId } from './AddPanelMenu';
import { BrowserSetupDialog, type BrowserConfig } from './BrowserSetupDialog';
import { CanvasActionsContext, type CanvasActions } from './CanvasContext';
import { CanvasEdge } from './CanvasEdge';
import { CanvasEdgeContext } from './CanvasEdgeContext';
import { CanvasNode } from './CanvasNodeRegistry';
import { CanvasToolbar, type CanvasTool } from './CanvasToolbar';
import { DEFAULT_DRAW, DrawingLayer, type DrawOptions } from './DrawingLayer';
import { PANEL_META, boundsOf } from './model/canvas-model';
import { buildTemplate } from './model/templates';
import { useCanvasCommands } from './canvas-commands-store';
import { closeBrowserWindow, attachmentInfo } from './canvas-backend';
import { useNodeRuntime } from './canvas-runtime-store';
import { useCanvasMedia } from './use-canvas-media';
import { useCanvasState } from './use-canvas-state';

const nodeTypes = { canvas: CanvasNode };
const edgeTypes = { canvas: CanvasEdge };
const LIVE_KINDS: PanelKind[] = ['terminal', 'agent'];
const MAX_DROPPED_FILES = 10;

type Props = {
  project: Project | null;
  workspace: Workspace | null;
  snapToGrid: boolean;
  minimap: boolean;
  onOpenTool: (kind: string) => void;
  onOpenFile: (path: string, line?: number) => void;
  onOpenDiff: (path: string, original: string) => void;
  onOpenAgentSettings: () => void;
  onCountsChange: (nodes: number, edges: number) => void;
  onNotice: (message: string) => void;
};

const isEditableTarget = (target: EventTarget | null) => target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"], .xterm, iframe') !== null;

/** Atualiza as preferências globais do Canvas (as mesmas de Configurações › Canvas) e avisa o restante da IDE. */
function updateCanvasPreferences(patch: { snapToGrid?: boolean; minimap?: boolean }) {
  const next = { ...loadPreferences(), ...patch };
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next));
  } catch {
    // sem armazenamento: vale só nesta sessão
  }
  window.dispatchEvent(new CustomEvent('cactos-ide:preferences', { detail: next }));
}

export function CanvasWorkspace({ project, workspace, snapToGrid, minimap, onOpenTool, onOpenFile, onOpenDiff, onOpenAgentSettings, onCountsChange, onNotice }: Props) {
  const canvas = useCanvasState(workspace);
  const { nodes, edges, selectedIds } = canvas;
  const flow = useReactFlow();
  const boardRef = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<CanvasTool>('select');
  const [draw, setDraw] = useState<DrawOptions>(DEFAULT_DRAW);
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null);
  const [agentPicker, setAgentPicker] = useState<{ nodeId: string | null } | null>(null);
  const [browserDialog, setBrowserDialog] = useState(false);
  const startRuntime = useNodeRuntime((state) => state.start);
  const runtimeByNode = useNodeRuntime((state) => state.byNode);
  const fitted = useRef<string | null>(null);
  const remote = Boolean(project?.path.startsWith('ssh://'));
  const hostLabel = remote ? 'SSH' : 'Este computador';

  // ───────── contagens para a barra de status ─────────
  useEffect(() => onCountsChange(nodes.length, edges.length), [nodes.length, edges.length, onCountsChange]);

  // ───────── viewport: restaura o salvo ou enquadra os painéis reais, uma vez por canvas ─────────
  useEffect(() => {
    if (!canvas.loaded || !workspace || fitted.current === workspace.id) return;
    fitted.current = workspace.id;
    const viewport = canvas.layout.viewport;
    window.setTimeout(() => {
      if (viewport) void flow.setViewport(viewport);
      else if (nodes.length) void flow.fitView({ padding: 0.2, maxZoom: 1, duration: 0 });
    }, 50);
  }, [canvas.loaded, workspace?.id]);

  const fit = useCallback(() => {
    const rects = nodes.map((node) => ({ id: node.id, x: node.position.x, y: node.position.y, width: node.width ?? 0, height: node.height ?? 0 }));
    if (!boundsOf(rects)) return;
    void flow.fitView({ padding: 0.2, maxZoom: 1, duration: 250 });
  }, [flow, nodes]);

  // ───────── remoção com política (sessões vivas pedem confirmação) ─────────
  const requestRemove = useCallback(
    async (ids: string[]) => {
      const targets = nodes.filter((node) => ids.includes(node.id));
      if (!targets.length) return;
      const live = targets.filter((node) => LIVE_KINDS.includes(node.data.kind as PanelKind) && ['running', 'starting'].includes(runtimeByNode[node.id]?.phase ?? 'idle'));
      if (live.length) {
        const accepted = await askConfirm({
          title: live.length === 1 ? 'Excluir um painel com sessão ativa?' : `Excluir ${live.length} painéis com sessão ativa?`,
          description: 'O terminal ou agente em execução será encerrado junto com o painel. Isso interrompe qualquer comando em andamento.',
          confirmLabel: 'Encerrar e excluir',
          destructive: true,
        });
        if (!accepted) return;
      }
      for (const node of targets) {
        const runtime = runtimeByNode[node.id];
        if (runtime?.sessionId) await terminateTerminal(runtime.sessionId).catch(() => undefined);
        if (node.data.kind === 'browser') await closeBrowserWindow(node.id).catch(() => undefined);
        useNodeRuntime.getState().forget(node.id);
      }
      canvas.removeNodes(targets.map((node) => node.id));
      onNotice(targets.length === 1 ? 'Painel excluído. Desfazer: ' + formatShortcut('Mod', 'Z') : `${targets.length} painéis excluídos. Desfazer: ${formatShortcut('Mod', 'Z')}`);
    },
    [nodes, runtimeByNode, canvas.removeNodes, onNotice],
  );

  // ───────── adicionar painéis ─────────
  const center = useCallback(() => {
    const rect = boardRef.current?.getBoundingClientRect();
    return flow.screenToFlowPosition({ x: (rect?.left ?? 0) + (rect?.width ?? 800) / 2, y: (rect?.top ?? 0) + (rect?.height ?? 600) / 2 });
  }, [flow]);

  const place = useCallback((kind: PanelKind) => {
    const meta = PANEL_META[kind];
    const middle = center();
    return { x: Math.round(middle.x - meta.width / 2), y: Math.round(middle.y - meta.height / 2) };
  }, [center]);

  const addAgent = (agent: AgentAdapterInfo) => {
    const target = agentPicker?.nodeId ?? null;
    const data = { provider: agent.id, executable: agent.executable, agentName: agentDisplayName(agent.id) };
    if (target) {
      canvas.updateNode(target, { title: agentDisplayName(agent.id), data });
      startRuntime(target);
    } else {
      const id = canvas.addPanel('agent', { title: agentDisplayName(agent.id), data, position: place('agent') });
      startRuntime(id);
    }
    setAgentPicker(null);
  };

  const addBrowser = (config: BrowserConfig) => {
    let host = '';
    try { host = new URL(config.url).host; } catch { /* validada antes */ }
    canvas.addPanel('browser', { title: config.name || host || 'Navegador', data: { url: config.url, name: config.name, profile: config.profile, device: config.device }, position: place('browser') });
    setBrowserDialog(false);
  };

  const addAttachment = useCallback(
    async (paths: string[], at?: { x: number; y: number }) => {
      for (const [index, path] of paths.slice(0, MAX_DROPPED_FILES).entries()) {
        try {
          const info = await attachmentInfo(path);
          if (!info.exists) { onNotice(`O arquivo “${info.name}” não existe mais.`); continue; }
          const base = at ?? place('attachment');
          canvas.addPanel('attachment', { title: info.name, data: { path, name: info.name }, position: { x: base.x + index * 32, y: base.y + index * 32 } });
        } catch (caught) {
          onNotice(runtimeErrorMessage(caught, 'Não foi possível anexar o arquivo.'));
        }
      }
    },
    [canvas.addPanel, onNotice, place],
  );

  const { captureToBoard, pasteImages } = useCanvasMedia({ projectPath: project?.path ?? null, remote, addAttachment, onNotice, limit: MAX_DROPPED_FILES });

  const choose = (id: AddItemId) => {
    if (id === 'screenshot') return void captureToBoard();
    if (id === 'agent') return setAgentPicker({ nodeId: null });
    if (id === 'browser') return setBrowserDialog(true);
    if (id === 'drawing') return setTool('draw');
    if (id === 'text') return setTool('text');
    if (id === 'attachment') {
      void selectFile().then((path) => { if (path) void addAttachment([path]); }).catch((caught) => onNotice(runtimeErrorMessage(caught, 'Não foi possível abrir o seletor de arquivos.')));
      return;
    }
    if (id === 'terminal') {
      const created = canvas.addPanel('terminal', { position: place('terminal') });
      startRuntime(created);
      return;
    }
    canvas.addPanel(id === 'notes' ? 'note' : id, { position: place(id === 'notes' ? 'note' : id) });
  };

  const unavailable = useMemo(() => {
    const reasons: Partial<Record<AddItemId, string>> = {};
    if (!project) { reasons.agent = reasons.terminal = reasons.git = reasons.checkpoints = reasons.orchestrator = reasons['orch-tasks'] = reasons['orch-memory'] = 'Abra um projeto primeiro.'; }
    if (remote) reasons.checkpoints = 'Checkpoints ainda não estão disponíveis em projetos SSH.';
    if (remote) reasons.orchestrator = reasons['orch-tasks'] = reasons['orch-memory'] = 'A orquestração ainda não está disponível em projetos SSH.';
    if (!isTauriRuntime) { reasons.agent = reasons.terminal = reasons.browser = reasons.attachment = 'Disponível na janela desktop da Cactos IDE.'; }
    return reasons;
  }, [project, remote]);

  // ───────── modelos e tarefas externas (fila de comandos) ─────────
  const queue = useCanvasCommands((state) => state.queue);
  useEffect(() => {
    if (!canvas.loaded || !workspace || queue.length === 0) return;
    const commands = useCanvasCommands.getState().take();
    void (async () => {
      for (const command of commands) {
        if (command.type === 'external-task') {
          const task: ExternalTask = command.task;
          const id = `external-task-${task.id}`;
          if (nodes.some((node) => node.id === id)) continue;
          canvas.addPanel('external-task', { id, title: task.title, data: { provider: task.provider, connectionId: task.connectionId, externalId: task.externalId, externalUrl: task.externalUrl, containerId: task.containerId, description: task.description, status: task.status, taskId: task.id }, select: false });
        } else if (command.type === 'orch-task') {
          // Uma única vez por Canvas: o nó mostra TODAS as tarefas e destaca a que está em foco.
          if (!nodes.some((node) => node.id === 'orch-tasks-live' || node.data?.kind === 'orch-tasks')) canvas.addPanel('orch-tasks', { id: 'orch-tasks-live', select: false });
        } else if (command.preset !== 'empty') {
          if (nodes.length > 0) {
            const accepted = await askConfirm({ title: 'Substituir o conteúdo deste canvas pelo modelo?', description: 'Os painéis atuais serão removidos (você pode desfazer logo em seguida).', confirmLabel: 'Substituir', destructive: true });
            if (!accepted) continue;
          }
          const template = buildTemplate(command.preset, project?.name ?? 'Projeto', project?.path ?? '');
          const created: Node[] = template.nodes.map((item) => ({ id: item.id, type: 'canvas', position: { x: item.x, y: item.y }, width: item.width, height: item.height, data: { ...item.data, kind: item.kind, title: item.title } }));
          const links: Edge[] = template.edges.map((edge) => ({ id: `edge-${crypto.randomUUID()}`, source: edge.source, target: edge.target, type: 'canvas' }));
          canvas.replace(created, links);
          window.setTimeout(() => void flow.fitView({ padding: 0.2, maxZoom: 1, duration: 200 }), 80);
        }
      }
    })();
  }, [queue, canvas.loaded, workspace?.id]);

  // ───────── arrastar tarefas externas e arquivos do sistema ─────────
  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type !== 'drop' || !boardRef.current) return;
        const rect = boardRef.current.getBoundingClientRect();
        const x = event.payload.position.x / window.devicePixelRatio;
        const y = event.payload.position.y / window.devicePixelRatio;
        if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return;
        void addAttachment(event.payload.paths, flow.screenToFlowPosition({ x, y }));
      })
      .then((cleanup) => (disposed ? cleanup() : (unlisten = cleanup)))
      .catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [addAttachment, flow]);

  // ───────── teclado ─────────
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (isEditableTarget(event.target)) return;
    const mod = isMac ? event.metaKey : event.ctrlKey;
    const key = event.key.toLowerCase();
    if (event.key === 'Escape') {
      if (connectingFrom) setConnectingFrom(null);
      else if (tool !== 'select') setTool('select');
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      const selectedEdges = edges.filter((edge) => edge.selected).map((edge) => edge.id);
      if (selectedEdges.length && !selectedIds.length) {
        event.preventDefault();
        canvas.removeEdges(selectedEdges);
        return;
      }
      if (selectedIds.length) {
        event.preventDefault();
        void requestRemove(selectedIds);
        return;
      }
    }
    if (mod && key === 'z') { event.preventDefault(); if (event.shiftKey) canvas.redo(); else canvas.undo(); return; }
    if (mod && key === 'y') { event.preventDefault(); canvas.redo(); return; }
    if (mod && key === 'd' && selectedIds.length) { event.preventDefault(); canvas.duplicateNodes(selectedIds); return; }
    if (mod && key === 'a') { event.preventDefault(); canvas.setNodes((current) => current.map((node) => ({ ...node, selected: true }))); return; }
    if (!mod && !event.altKey) {
      if (key === 'v') setTool('select');
      else if (key === 'h') setTool('hand');
      else if (key === 't') setTool('text');
      else if (key === 'd') setTool('draw');
      else if (key === '1') fit();
      else if (event.key.startsWith('Arrow') && selectedIds.length) {
        event.preventDefault();
        const step = event.shiftKey ? 32 : 8;
        const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key] ?? [0, 0];
        canvas.replace(nodes.map((node) => (selectedIds.includes(node.id) ? { ...node, position: { x: node.position.x + delta[0], y: node.position.y + delta[1] } } : node)));
      }
    }
  };

  const agentNodes = useMemo(
    () => nodes.filter((node) => node.data.kind === 'agent').map((node) => ({ id: node.id, title: String(node.data.title ?? 'Agente'), sessionId: runtimeByNode[node.id]?.sessionId ?? null })),
    [nodes, runtimeByNode],
  );

  // ───────── ações expostas aos nós ─────────
  const expandedIds = useMemo(() => nodes.filter((node) => Boolean(node.data.restore)).map((node) => node.id), [nodes]);
  const toggleExpand = useCallback(
    (id: string) => {
      const node = flow.getNode(id);
      if (!node) return;
      const restore = node.data.restore as { x: number; y: number; width: number; height: number } | null | undefined;
      if (restore) {
        canvas.updateNode(id, { x: restore.x, y: restore.y, width: restore.width, height: restore.height, data: { restore: null } });
        return canvas.commit();
      }
      const meta = PANEL_META[node.data.kind as PanelKind];
      const rect = document.querySelector('.react-flow')?.getBoundingClientRect();
      const view = flow.getViewport();
      const paneWidth = rect?.width ?? window.innerWidth;
      const paneHeight = rect?.height ?? window.innerHeight;
      const width = Math.max(meta.minWidth, Math.round((paneWidth * 0.9) / view.zoom));
      const height = Math.max(meta.minHeight, Math.round((paneHeight * 0.9) / view.zoom));
      const x = Math.round((paneWidth / 2 - view.x) / view.zoom - width / 2);
      const y = Math.round((paneHeight / 2 - view.y) / view.zoom - height / 2);
      canvas.updateNode(id, { x, y, width, height, data: { restore: { x: node.position.x, y: node.position.y, width: node.width ?? meta.width, height: node.height ?? meta.height } } });
      canvas.commit();
    },
    [flow, canvas.updateNode, canvas.commit],
  );
  const actions: CanvasActions = useMemo(
    () => ({
      project,
      workspace,
      hostLabel,
      isRemote: remote,
      selectedCount: selectedIds.length,
      connectingFrom,
      updateNode: canvas.updateNode,
      removeNode: (id) => void requestRemove([id]),
      duplicateNode: (id) => void canvas.duplicateNodes([id]),
      beginConnect: (id) => { setConnectingFrom(id); onNotice('Escolha o painel de destino (Esc cancela). A conexão é só visual.'); },
      openTool: onOpenTool,
      commit: () => canvas.commit(),
      openFile: onOpenFile,
      openDiff: onOpenDiff,
      chooseAgentFor: (nodeId) => setAgentPicker({ nodeId }),
      reorderNode: (id, direction) => canvas.reorder([id], direction),
      agentNodes,
      expandedIds,
      toggleExpand,
      notify: onNotice,
      linkNodes: (sourceId, targetId, label) => canvas.connect({ source: sourceId, target: targetId, sourceHandle: 'out', targetHandle: 'in' }, label) !== null,
      typeIntoNode: async (nodeId, text) => {
        const sessionId = runtimeByNode[nodeId]?.sessionId;
        if (!sessionId) return false;
        await writeTerminal(sessionId, text);
        return true;
      },
    }),
    [project, workspace, hostLabel, remote, selectedIds.length, connectingFrom, agentNodes, expandedIds, toggleExpand, runtimeByNode, canvas.updateNode, canvas.duplicateNodes, canvas.commit, canvas.reorder, requestRemove, onOpenTool, onOpenFile, onOpenDiff, onNotice],
  );
  const edgeActions = useMemo(() => ({ updateEdge: canvas.updateEdge, removeEdges: canvas.removeEdges }), [canvas.updateEdge, canvas.removeEdges]);

  const onPaneClick = (event: React.MouseEvent) => {
    if (connectingFrom) return setConnectingFrom(null);
    if (tool !== 'text') return;
    const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    canvas.addPanel('text', { data: { editing: true, text: '' }, position: { x: Math.round(at.x), y: Math.round(at.y) } });
    setTool('select');
  };

  const multi = selectedIds.length > 1;
  const selectedRects = nodes.filter((node) => node.selected);

  if (!workspace) return null;
  return (
    <CanvasActionsContext.Provider value={actions}>
      <CanvasEdgeContext.Provider value={edgeActions}>
        <div
          ref={boardRef}
          className="cv-board"
          data-tool={tool}
          data-connecting={connectingFrom ? true : undefined}
          tabIndex={0}
          aria-label={`Canvas ${workspace.name}`}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            if (isEditableTarget(event.target)) return;
            const files = imagesFromTransfer(event.clipboardData);
            if (files.length === 0) return;
            event.preventDefault();
            void pasteImages(files);
          }}
          onDragOver={(event) => { if (event.dataTransfer.types.includes(EXTERNAL_TASK_DRAG_TYPE)) event.preventDefault(); }}
          onDrop={(event) => {
            const task = parseExternalTaskDrag(event.dataTransfer);
            if (!task) return;
            event.preventDefault();
            const parsed = externalTaskSchema.safeParse(task);
            if (parsed.success) useCanvasCommands.getState().push({ type: 'external-task', task: parsed.data });
          }}
        >
          {canvas.loadError && (
            <div className="cv-banner cv-banner--error" role="alert">{canvas.loadError}</div>
          )}
          {canvas.saveError && (
            <div className="cv-banner cv-banner--error" role="alert"><span>{canvas.saveError}</span><button type="button" onClick={canvas.retrySave}>Tentar salvar de novo</button></div>
          )}
          {connectingFrom && <div className="cv-banner" role="status">Clique no painel de destino para conectar (conexão visual). Esc cancela.</div>}
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={canvas.onNodesChange}
            onEdgesChange={canvas.onEdgesChange}
            onConnect={(connection) => canvas.connect(connection)}
            onNodeDragStop={() => canvas.commit()}
            onNodeClick={(_event, node) => {
              if (connectingFrom && connectingFrom !== node.id) {
                const id = canvas.connect({ source: connectingFrom, target: node.id, sourceHandle: 'out', targetHandle: 'in' });
                setConnectingFrom(null);
                if (!id) onNotice('Esses painéis já estão conectados.');
              }
            }}
            onPaneClick={onPaneClick}
            onMoveEnd={(_event, viewport) => canvas.saveLayout({ viewport })}
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
            selectionOnDrag={tool === 'select'}
            selectionMode={SelectionMode.Partial}
            panOnDrag={tool === 'hand' ? true : tool === 'select' ? [1, 2] : false}
            panOnScroll
            panActivationKeyCode="Space"
            zoomActivationKeyCode={['Meta', 'Control']}
            zoomOnScroll={false}
            zoomOnPinch
            zoomOnDoubleClick={false}
            minZoom={0.1}
            maxZoom={2}
            snapToGrid={snapToGrid}
            snapGrid={[16, 16]}
            nodesDraggable={tool === 'select'}
            elementsSelectable={tool === 'select'}
            nodesConnectable={tool === 'select'}
            nodeDragThreshold={3}
            proOptions={{ hideAttribution: true }}
            onlyRenderVisibleElements
            defaultEdgeOptions={{ type: 'canvas' }}
          >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="var(--ds-border)" />
            {minimap && <MiniMap pannable zoomable position="top-right" className="cv-minimap" ariaLabel="Minimapa do Canvas" />}
            {multi && (
              <NodeToolbar nodeId={selectedIds} isVisible position={Position.Top} offset={12}>
                <div role="toolbar" aria-label="Ações da seleção" className="cv-toolbar-inner">
                  <IconButton label="Alinhar à esquerda" size="sm" onClick={() => canvas.align(selectedIds, 'left')}><AlignStartVertical size={14} aria-hidden /></IconButton>
                  <IconButton label="Centralizar na horizontal" size="sm" onClick={() => canvas.align(selectedIds, 'center')}><AlignCenterVertical size={14} aria-hidden /></IconButton>
                  <IconButton label="Alinhar à direita" size="sm" onClick={() => canvas.align(selectedIds, 'right')}><AlignEndVertical size={14} aria-hidden /></IconButton>
                  <IconButton label="Alinhar ao topo" size="sm" onClick={() => canvas.align(selectedIds, 'top')}><AlignStartHorizontal size={14} aria-hidden /></IconButton>
                  <IconButton label="Centralizar na vertical" size="sm" onClick={() => canvas.align(selectedIds, 'middle')}><AlignCenterHorizontal size={14} aria-hidden /></IconButton>
                  <IconButton label="Alinhar embaixo" size="sm" onClick={() => canvas.align(selectedIds, 'bottom')}><AlignEndHorizontal size={14} aria-hidden /></IconButton>
                  <span className="cv-toolbar-sep" />
                  <button type="button" className="cv-chip-btn" disabled={selectedRects.length < 3} title="Distribuir na horizontal (3 ou mais)" onClick={() => canvas.distribute(selectedIds, 'horizontal')}>↔</button>
                  <button type="button" className="cv-chip-btn" disabled={selectedRects.length < 3} title="Distribuir na vertical (3 ou mais)" onClick={() => canvas.distribute(selectedIds, 'vertical')}>↕</button>
                  <span className="cv-toolbar-sep" />
                  <IconButton label="Trazer para frente" size="sm" onClick={() => canvas.reorder(selectedIds, 'front')}><ArrowUpToLine size={14} aria-hidden /></IconButton>
                  <IconButton label="Enviar para trás" size="sm" onClick={() => canvas.reorder(selectedIds, 'back')}><ArrowDownToLine size={14} aria-hidden /></IconButton>
                  <IconButton label="Duplicar seleção" size="sm" onClick={() => canvas.duplicateNodes(selectedIds)}><Copy size={14} aria-hidden /></IconButton>
                  <IconButton label="Excluir seleção" size="sm" onClick={() => void requestRemove(selectedIds)}><Trash2 size={14} aria-hidden /></IconButton>
                </div>
              </NodeToolbar>
            )}
            <Panel position="bottom-center" className="cv-panel-bottom">
              <CanvasToolbar
                tool={tool}
                onTool={setTool}
                onChoose={choose}
                unavailable={unavailable}
                onOrganize={() => canvas.organize()}
                onFit={fit}
                onUndo={canvas.undo}
                onRedo={canvas.redo}
                canUndo={canvas.canUndo}
                canRedo={canvas.canRedo}
                draw={draw}
                onDraw={setDraw}
                snapToGrid={snapToGrid}
                minimap={minimap}
                onSettings={updateCanvasPreferences}
                hasNodes={nodes.length > 0}
              />
            </Panel>
            {tool === 'draw' && (
              <DrawingLayer
                options={draw}
                nodes={nodes}
                onStroke={(stroke) => canvas.addPanel('drawing', { position: stroke.position, width: stroke.width, height: stroke.height, data: stroke.data, title: 'Desenho', select: false })}
                onErase={(ids) => canvas.removeNodes(ids)}
                onErasePreview={(ids) => canvas.setNodes((current) => current.map((node) => (ids.includes(node.id) ? { ...node, style: { ...node.style, opacity: 0.25 } } : node.style?.opacity !== undefined ? { ...node, style: { ...node.style, opacity: undefined } } : node)))}
              />
            )}
          </ReactFlow>
          {!canvas.loaded && !canvas.loadError && <div className="cv-banner" role="status">Carregando canvas…</div>}
          {canvas.loaded && nodes.length === 0 && (
            <div className="cv-hint" aria-hidden>
              <strong>Canvas vazio</strong>
              <span>Use + para adicionar um painel: agente, terminal, notas, navegador…</span>
            </div>
          )}
          <AgentPickerDialog
            open={agentPicker !== null}
            projectPath={project?.path ?? null}
            hostLabel={hostLabel}
            onCancel={() => setAgentPicker(null)}
            onChoose={addAgent}
            onConfigure={() => { setAgentPicker(null); onOpenAgentSettings(); }}
          />
          <BrowserSetupDialog open={browserDialog} onCancel={() => setBrowserDialog(false)} onConfirm={addBrowser} />
        </div>
      </CanvasEdgeContext.Provider>
    </CanvasActionsContext.Provider>
  );
}
