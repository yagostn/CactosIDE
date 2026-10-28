import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addEdge, applyEdgeChanges, applyNodeChanges, type Connection, type Edge, type EdgeChange, type Node, type NodeChange } from '@xyflow/react';
import type { PanelKind, Workspace } from '@cactos-ide/shared-types';
import {
  deleteWorkspaceConnection,
  deleteWorkspacePanel,
  loadWorkspaceConnections,
  loadWorkspacePanels,
  runtimeErrorMessage,
  saveWorkspaceConnection,
  saveWorkspaceLayout,
  saveWorkspacePanels,
} from '../../lib/runtime';
import {
  PANEL_META,
  alignPanels,
  canRedo,
  canUndo,
  clampSize,
  createHistory,
  distributePanels,
  findFreeSpot,
  organizePanels,
  parseLayout,
  pushHistory,
  redoHistory,
  serializeLayout,
  undoHistory,
  type AlignMode,
  type CanvasLayout,
  type History,
  type PanelRect,
} from './model/canvas-model';
import { diffSnapshots, isEmptyDiff, nodeToSnapshot, panelToNode, snapshotOf, snapshotToNode, type CanvasSnapshot, type SnapshotDiff } from './model/snapshot';

const EMPTY: CanvasSnapshot = { panels: [], edges: [] };
const rectOf = (node: Node): PanelRect => {
  const snap = nodeToSnapshot(node);
  return { id: node.id, x: snap.x, y: snap.y, width: snap.width, height: snap.height };
};

export type AddPanelOptions = { id?: string; title?: string; data?: Record<string, unknown>; width?: number; height?: number; position?: { x: number; y: number }; select?: boolean };

/**
 * Estado do Canvas de UM workspace: carrega painéis/conexões/layout, aplica as mudanças do React Flow,
 * persiste só o que mudou (em lote, na ordem certa) e mantém desfazer/refazer. Sessões vivas (PTY,
 * webviews) NÃO ficam aqui: moram em stores próprios, indexados pelo id do nó.
 */
export function useCanvasState(workspace: Workspace | null) {
  const workspaceId = workspace?.id ?? null;
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [layout, setLayout] = useState<CanvasLayout>(() => parseLayout(null));
  const [historyVersion, setHistoryVersion] = useState(0);

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  const committed = useRef<CanvasSnapshot>(EMPTY);
  const history = useRef<History<CanvasSnapshot>>(createHistory(EMPTY));
  const queue = useRef<Promise<void>>(Promise.resolve());
  const workspaceRef = useRef(workspaceId);
  workspaceRef.current = workspaceId;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const layoutTimer = useRef<number | null>(null);
  /** Diferenças que falharam ao salvar: ficam na tela e são reenviadas por `retrySave`. */
  const failed = useRef<Array<{ workspace: string; diff: SnapshotDiff }>>([]);

  // ───────── carregar ─────────
  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setLoadError(null);
    setNodes([]);
    setEdges([]);
    committed.current = EMPTY;
    history.current = createHistory(EMPTY);
    setHistoryVersion((value) => value + 1);
    if (!workspace) return;
    void Promise.all([loadWorkspacePanels(workspace.id), loadWorkspaceConnections(workspace.id)])
      .then(([panels, connections]) => {
        if (cancelled) return;
        const loadedNodes = panels.map(panelToNode);
        const ids = new Set(loadedNodes.map((node) => node.id));
        const loadedEdges: Edge[] = connections
          .filter((connection) => ids.has(connection.sourcePanelId) && ids.has(connection.targetPanelId))
          .map((connection) => ({ id: connection.id, source: connection.sourcePanelId, target: connection.targetPanelId, label: connection.label ?? undefined, type: 'canvas' }));
        const snapshot = snapshotOf(loadedNodes, loadedEdges);
        committed.current = snapshot;
        history.current = createHistory(snapshot);
        setNodes(loadedNodes);
        setEdges(loadedEdges);
        setLayout(parseLayout(workspace.layout));
        setLoaded(true);
        setHistoryVersion((value) => value + 1);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setLoadError(runtimeErrorMessage(caught, 'Não foi possível carregar este canvas.'));
      });
    return () => {
      cancelled = true;
    };
    // O canvas só recarrega ao trocar de workspace (id), não a cada renomeação.
  }, [workspaceId]);

  // ───────── persistência (fila serial, ordem: painéis → conexões novas → remoções) ─────────
  const persist = useCallback((targetWorkspace: string, diff: SnapshotDiff) => {
    queue.current = queue.current.then(async () => {
      try {
        await saveWorkspacePanels(diff.upsertPanels.map((panel) => ({ ...panel, workspaceId: targetWorkspace })));
        for (const edge of diff.upsertEdges) await saveWorkspaceConnection({ id: edge.id, workspaceId: targetWorkspace, sourcePanelId: edge.source, targetPanelId: edge.target, ...(edge.label ? { label: edge.label } : {}) });
        for (const id of diff.removeEdgeIds) await deleteWorkspaceConnection(id);
        for (const id of diff.removePanelIds) await deleteWorkspacePanel(id);
        setSaveError(null);
      } catch (caught) {
        failed.current.push({ workspace: targetWorkspace, diff });
        setSaveError(runtimeErrorMessage(caught, 'Não foi possível salvar as alterações do canvas. Elas continuam na tela; tente novamente.'));
      }
    });
    return queue.current;
  }, []);

  /** Reenvia, na ordem, o que não foi salvo. */
  const retrySave = useCallback(() => {
    const pending = failed.current;
    failed.current = [];
    setSaveError(null);
    for (const item of pending) void persist(item.workspace, item.diff);
  }, [persist]);

  /** Persiste a diferença entre o último estado salvo e o atual (ou o informado) e registra o passo no histórico. */
  const commit = useCallback(
    (nextNodes: Node[] = nodesRef.current, nextEdges: Edge[] = edgesRef.current, options: { history?: boolean } = {}) => {
      const target = workspaceRef.current;
      if (!target) return;
      const next = snapshotOf(nextNodes, nextEdges);
      const diff = diffSnapshots(committed.current, next);
      if (isEmptyDiff(diff)) return;
      committed.current = next;
      if (options.history !== false) {
        history.current = pushHistory(history.current, next);
        setHistoryVersion((value) => value + 1);
      } else {
        history.current = { ...history.current, present: next };
      }
      void persist(target, diff);
    },
    [persist],
  );

  /** Aplica novos nós/arestas ao estado e persiste de uma vez. */
  const replace = useCallback(
    (nextNodes: Node[], nextEdges: Edge[] = edgesRef.current, options: { history?: boolean } = {}) => {
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      setNodes(nextNodes);
      setEdges(nextEdges);
      commit(nextNodes, nextEdges, options);
    },
    [commit],
  );

  // ───────── mudanças vindas do React Flow ─────────
  const onNodesChange = useCallback((changes: NodeChange<Node>[]) => {
    // Exclusão é sempre explícita (toolbar/menu/Delete tratados pela UI, com confirmação quando há sessão).
    const allowed = changes.filter((change) => change.type !== 'remove');
    if (allowed.length) setNodes((current) => applyNodeChanges(allowed, current));
  }, []);
  const onEdgesChange = useCallback((changes: EdgeChange<Edge>[]) => {
    const allowed = changes.filter((change) => change.type !== 'remove');
    if (allowed.length) setEdges((current) => applyEdgeChanges(allowed, current));
  }, []);

  const connect = useCallback(
    (connection: Connection, label = '') => {
      if (!connection.source || !connection.target || connection.source === connection.target) return null;
      if (edgesRef.current.some((edge) => edge.source === connection.source && edge.target === connection.target)) return null;
      const id = `edge-${crypto.randomUUID()}`;
      const edge: Edge = { id, source: connection.source, target: connection.target, label: label || undefined, type: 'canvas' };
      replace(nodesRef.current, addEdge(edge, edgesRef.current));
      return id;
    },
    [replace],
  );

  const updateEdge = useCallback((id: string, patch: { label?: string }) => replace(nodesRef.current, edgesRef.current.map((edge) => (edge.id === id ? { ...edge, label: patch.label || undefined } : edge))), [replace]);
  const removeEdges = useCallback((ids: string[]) => replace(nodesRef.current, edgesRef.current.filter((edge) => !ids.includes(edge.id))), [replace]);

  // ───────── painéis ─────────
  const addPanel = useCallback(
    (kind: PanelKind, options: AddPanelOptions = {}) => {
      const meta = PANEL_META[kind];
      const size = clampSize(kind, options.width ?? meta.width, options.height ?? meta.height);
      const position = options.position ?? findFreeSpot(nodesRef.current.map(rectOf), size, { x: 96, y: 96 });
      const id = options.id ?? `panel-${crypto.randomUUID()}`;
      const top = nodesRef.current.reduce((max, node) => Math.max(max, node.zIndex ?? 0), 0);
      const node: Node = {
        id,
        type: 'canvas',
        position,
        ...size,
        zIndex: top + 1,
        selected: options.select ?? true,
        data: { ...(options.data ?? {}), kind, title: options.title ?? meta.label },
      };
      const cleared = nodesRef.current.map((existing) => (existing.selected && node.selected ? { ...existing, selected: false } : existing));
      replace([...cleared, node]);
      return id;
    },
    [replace],
  );

  const updateNode = useCallback(
    (id: string, patch: { title?: string; data?: Record<string, unknown>; width?: number; height?: number; x?: number; y?: number }, options: { history?: boolean } = {}) => {
      const next = nodesRef.current.map((node) => {
        if (node.id !== id) return node;
        const kind = node.data.kind as PanelKind;
        const size = patch.width !== undefined || patch.height !== undefined ? clampSize(kind, patch.width ?? node.width ?? 0, patch.height ?? node.height ?? 0) : null;
        const moved = patch.x !== undefined || patch.y !== undefined ? { position: { x: patch.x ?? node.position.x, y: patch.y ?? node.position.y } } : {};
        return { ...node, ...(size ?? {}), ...moved, data: { ...node.data, ...(patch.data ?? {}), ...(patch.title !== undefined ? { title: patch.title } : {}) } };
      });
      replace(next, edgesRef.current, options);
    },
    [replace],
  );

  const removeNodes = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      const gone = new Set(ids);
      replace(nodesRef.current.filter((node) => !gone.has(node.id)), edgesRef.current.filter((edge) => !gone.has(edge.source) && !gone.has(edge.target)));
    },
    [replace],
  );

  const duplicateNodes = useCallback(
    (ids: string[]) => {
      const sources = nodesRef.current.filter((node) => ids.includes(node.id));
      if (!sources.length) return [];
      const top = nodesRef.current.reduce((max, node) => Math.max(max, node.zIndex ?? 0), 0);
      const copies = sources.map((node, index): Node => ({
        ...node,
        id: `panel-${crypto.randomUUID()}`,
        position: { x: node.position.x + 40, y: node.position.y + 40 },
        zIndex: top + 1 + index,
        selected: true,
        // sessões vivas e ponteiros de execução nunca são copiados
        data: Object.fromEntries(Object.entries(node.data).filter(([key]) => !['terminalSessionId', 'comments'].includes(key))),
      }));
      replace([...nodesRef.current.map((node) => ({ ...node, selected: false })), ...copies]);
      return copies.map((node) => node.id);
    },
    [replace],
  );

  const reorder = useCallback(
    (ids: string[], direction: 'front' | 'back') => {
      const top = nodesRef.current.reduce((max, node) => Math.max(max, node.zIndex ?? 0), 0);
      const bottom = nodesRef.current.reduce((min, node) => Math.min(min, node.zIndex ?? 0), 0);
      let step = 0;
      replace(
        nodesRef.current.map((node) => {
          if (!ids.includes(node.id)) return node;
          step += 1;
          return { ...node, zIndex: direction === 'front' ? top + step : bottom - step };
        }),
      );
    },
    [replace],
  );

  const moveMany = useCallback(
    (positions: Map<string, { x: number; y: number }>) => {
      if (!positions.size) return;
      replace(nodesRef.current.map((node) => (positions.has(node.id) ? { ...node, position: positions.get(node.id)! } : node)));
    },
    [replace],
  );

  const organize = useCallback(() => moveMany(organizePanels(nodesRef.current.map(rectOf))), [moveMany]);
  const align = useCallback((ids: string[], mode: AlignMode) => moveMany(alignPanels(nodesRef.current.filter((node) => ids.includes(node.id)).map(rectOf), mode)), [moveMany]);
  const distribute = useCallback((ids: string[], axis: 'horizontal' | 'vertical') => moveMany(distributePanels(nodesRef.current.filter((node) => ids.includes(node.id)).map(rectOf), axis)), [moveMany]);

  // ───────── desfazer / refazer ─────────
  const applySnapshot = useCallback(
    (snapshot: CanvasSnapshot) => {
      const target = workspaceRef.current;
      if (!target) return;
      const diff = diffSnapshots(committed.current, snapshot);
      const nextNodes = snapshot.panels.map(snapshotToNode);
      const nextEdges: Edge[] = snapshot.edges.map((edge) => ({ id: edge.id, source: edge.source, target: edge.target, label: edge.label || undefined, type: 'canvas' }));
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      setNodes(nextNodes);
      setEdges(nextEdges);
      committed.current = snapshot;
      if (!isEmptyDiff(diff)) void persist(target, diff);
    },
    [persist],
  );
  const undo = useCallback(() => {
    history.current = undoHistory(history.current);
    setHistoryVersion((value) => value + 1);
    applySnapshot(history.current.present);
  }, [applySnapshot]);
  const redo = useCallback(() => {
    history.current = redoHistory(history.current);
    setHistoryVersion((value) => value + 1);
    applySnapshot(history.current.present);
  }, [applySnapshot]);

  // ───────── layout (viewport) ─────────
  const saveLayout = useCallback((next: Partial<Omit<CanvasLayout, 'version'>>) => {
    const target = workspaceRef.current;
    if (!target) return;
    const merged = { ...layoutRef.current, ...next };
    layoutRef.current = merged;
    if (layoutTimer.current) window.clearTimeout(layoutTimer.current);
    layoutTimer.current = window.setTimeout(() => {
      void saveWorkspaceLayout(target, serializeLayout({ viewport: merged.viewport, snap: merged.snap })).catch(() => undefined);
    }, 600);
  }, []);
  useEffect(() => () => { if (layoutTimer.current) window.clearTimeout(layoutTimer.current); }, []);

  // `historyVersion` força os botões a reavaliarem canUndo/canRedo.
  const undoable = useMemo(() => canUndo(history.current), [historyVersion]);
  const redoable = useMemo(() => canRedo(history.current), [historyVersion]);

  const selectedIds = useMemo(() => nodes.filter((node) => node.selected).map((node) => node.id), [nodes]);

  return {
    nodes, edges, loaded, loadError, saveError, retrySave, layout,
    selectedIds, canUndo: undoable, canRedo: redoable,
    onNodesChange, onEdgesChange, commit, replace, connect, updateEdge, removeEdges,
    addPanel, updateNode, removeNodes, duplicateNodes, reorder, organize, align, distribute, undo, redo, saveLayout,
    setNodes,
  };
}

export type CanvasState = ReturnType<typeof useCanvasState>;
