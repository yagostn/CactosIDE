import type { Edge, Node } from '@xyflow/react';
import type { PanelKind, WorkspacePanel } from '@cactos-ide/shared-types';
import { PANEL_META, clampSize, isPanelKind } from './canvas-model';

/**
 * Conversão entre o que o backend guarda (painéis/conexões) e o que o React Flow renderiza, mais
 * instantâneos comparáveis para desfazer/refazer. Tudo que vai ao banco é JSON puro: sem funções,
 * sem estado de execução (PTY, PID, webview) e sem segredos.
 */

export type PanelData = Record<string, unknown> & { kind: PanelKind; title: string };
export type PanelSnapshot = { id: string; kind: PanelKind; title: string; x: number; y: number; width: number; height: number; data: Record<string, unknown> };
export type EdgeSnapshot = { id: string; source: string; target: string; label: string };
export type CanvasSnapshot = { panels: PanelSnapshot[]; edges: EdgeSnapshot[] };

/** Chaves efêmeras que nunca são persistidas. */
const EPHEMERAL_KEYS = new Set(['onDelete', 'sessionId', 'pid', 'running', 'webviewLabel']);

export function sanitizeData(data: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (EPHEMERAL_KEYS.has(key) || typeof value === 'function' || value === undefined) continue;
    clean[key] = value;
  }
  return clean;
}

const LEGACY_PROVIDERS: Record<string, string> = { anthropic: 'claude', google: 'gemini', openai: 'codex' };

const finiteOr = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** Painel salvo → nó. Dados inválidos viram valores seguros (tipo desconhecido vira Bloco de notas). */
export function panelToNode(panel: WorkspacePanel): Node {
  const kind: PanelKind = isPanelKind(panel.kind) ? panel.kind : 'note';
  const meta = PANEL_META[kind];
  const { width, height } = clampSize(kind, finiteOr(panel.width, meta.width), finiteOr(panel.height, meta.height));
  const z = typeof panel.data?.z === 'number' ? panel.data.z : 0;
  const data: Record<string, unknown> = { ...sanitizeData(panel.data ?? {}) };
  // Nós de agente antigos guardavam o provedor ("anthropic"/"google"); agora é o id do adapter.
  if (kind === 'agent' && typeof data.provider === 'string') data.provider = LEGACY_PROVIDERS[data.provider] ?? data.provider;
  return {
    id: panel.id,
    type: 'canvas',
    position: { x: finiteOr(panel.x, 0), y: finiteOr(panel.y, 0) },
    width,
    height,
    zIndex: z,
    data: { ...data, kind, title: panel.title || meta.label },
  };
}

export function nodeToSnapshot(node: Node): PanelSnapshot {
  const kind: PanelKind = isPanelKind(node.data?.kind) ? (node.data.kind as PanelKind) : 'note';
  const meta = PANEL_META[kind];
  const { width, height } = clampSize(kind, finiteOr(node.width ?? node.measured?.width, meta.width), finiteOr(node.height ?? node.measured?.height, meta.height));
  const { kind: _kind, title, ...rest } = node.data as PanelData;
  void _kind;
  return {
    id: node.id,
    kind,
    title: String(title ?? meta.label),
    x: Math.round(node.position.x),
    y: Math.round(node.position.y),
    width: Math.round(width),
    height: Math.round(height),
    data: { ...sanitizeData(rest), ...(node.zIndex ? { z: node.zIndex } : {}) },
  };
}

export function snapshotToNode(panel: PanelSnapshot): Node {
  return panelToNode({ ...panel, workspaceId: '' });
}

export const edgeToSnapshot = (edge: Edge): EdgeSnapshot => ({ id: edge.id, source: edge.source, target: edge.target, label: typeof edge.label === 'string' ? edge.label : '' });

export const snapshotOf = (nodes: Node[], edges: Edge[]): CanvasSnapshot => ({
  panels: nodes.map(nodeToSnapshot).sort((a, b) => a.id.localeCompare(b.id)),
  edges: edges.map(edgeToSnapshot).sort((a, b) => a.id.localeCompare(b.id)),
});

export type SnapshotDiff = { upsertPanels: PanelSnapshot[]; removePanelIds: string[]; upsertEdges: EdgeSnapshot[]; removeEdgeIds: string[] };

/** O que persistir para ir do estado `from` ao `to` (usado por desfazer/refazer e por lotes). */
export function diffSnapshots(from: CanvasSnapshot, to: CanvasSnapshot): SnapshotDiff {
  const fromPanels = new Map(from.panels.map((panel) => [panel.id, JSON.stringify(panel)]));
  const toPanels = new Map(to.panels.map((panel) => [panel.id, JSON.stringify(panel)]));
  const fromEdges = new Map(from.edges.map((edge) => [edge.id, JSON.stringify(edge)]));
  const toEdges = new Map(to.edges.map((edge) => [edge.id, JSON.stringify(edge)]));
  return {
    upsertPanels: to.panels.filter((panel) => fromPanels.get(panel.id) !== toPanels.get(panel.id)),
    removePanelIds: from.panels.filter((panel) => !toPanels.has(panel.id)).map((panel) => panel.id),
    upsertEdges: to.edges.filter((edge) => fromEdges.get(edge.id) !== toEdges.get(edge.id)),
    removeEdgeIds: from.edges.filter((edge) => !toEdges.has(edge.id)).map((edge) => edge.id),
  };
}

export const isEmptyDiff = (diff: SnapshotDiff): boolean =>
  diff.upsertPanels.length + diff.removePanelIds.length + diff.upsertEdges.length + diff.removeEdgeIds.length === 0;
