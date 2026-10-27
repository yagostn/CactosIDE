import type { PanelKind } from '@cactos-ide/shared-types';

/** Modelo puro do Canvas (sem React): tipos, limites, organizar/alinhar, histórico e layout versionado. */

export const CANVAS_LAYOUT_VERSION = 2;

export type PanelRect = { id: string; x: number; y: number; width: number; height: number };
export type Viewport = { x: number; y: number; zoom: number };
export type CanvasLayout = { version: typeof CANVAS_LAYOUT_VERSION; viewport: Viewport | null; snap: boolean | null };

type KindMeta = { label: string; minWidth: number; minHeight: number; width: number; height: number };

export const PANEL_META: Record<PanelKind, KindMeta> = {
  agent: { label: 'Agente CLI', minWidth: 360, minHeight: 240, width: 640, height: 400 },
  terminal: { label: 'Terminal', minWidth: 320, minHeight: 200, width: 600, height: 360 },
  editor: { label: 'Bloco de notas', minWidth: 280, minHeight: 200, width: 460, height: 360 },
  note: { label: 'Bloco de notas', minWidth: 280, minHeight: 200, width: 460, height: 360 },
  git: { label: 'Git', minWidth: 300, minHeight: 220, width: 420, height: 380 },
  browser: { label: 'Navegador', minWidth: 360, minHeight: 260, width: 640, height: 440 },
  tasks: { label: 'Tarefas', minWidth: 320, minHeight: 240, width: 460, height: 400 },
  'external-task': { label: 'Tarefa externa', minWidth: 240, minHeight: 140, width: 300, height: 180 },
  text: { label: 'Texto', minWidth: 80, minHeight: 32, width: 240, height: 56 },
  drawing: { label: 'Desenho', minWidth: 8, minHeight: 8, width: 8, height: 8 },
  attachment: { label: 'Anexo', minWidth: 200, minHeight: 120, width: 280, height: 200 },
  checkpoints: { label: 'Checkpoints', minWidth: 340, minHeight: 260, width: 480, height: 460 },
  orchestrator: { label: 'Supervisor', minWidth: 380, minHeight: 300, width: 560, height: 520 },
  'orch-tasks': { label: 'Gerenciador de tarefas', minWidth: 420, minHeight: 320, width: 680, height: 560 },
  'orch-memory': { label: 'Memória do projeto', minWidth: 340, minHeight: 260, width: 480, height: 460 },
};

export const MAX_PANEL_SIZE = 4000;
const KNOWN = new Set(Object.keys(PANEL_META));
export const isPanelKind = (value: unknown): value is PanelKind => typeof value === 'string' && KNOWN.has(value);

export function clampSize(kind: PanelKind, width: number, height: number): { width: number; height: number } {
  const meta = PANEL_META[kind];
  const fit = (value: number, min: number) => Math.min(MAX_PANEL_SIZE, Math.max(min, Number.isFinite(value) ? value : min));
  return { width: fit(width, meta.minWidth), height: fit(height, meta.minHeight) };
}

// ───────────── layout versionado ─────────────

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Lê o layout salvo (v1 vazio `{}` incluído) sem lançar: lixo vira layout padrão. */
export function parseLayout(raw: string | null | undefined): CanvasLayout {
  const base: CanvasLayout = { version: CANVAS_LAYOUT_VERSION, viewport: null, snap: null };
  if (!raw) return base;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return base;
    const viewport =
      isRecord(parsed.viewport) && finite(parsed.viewport.x) && finite(parsed.viewport.y) && finite(parsed.viewport.zoom) && parsed.viewport.zoom > 0.05 && parsed.viewport.zoom < 8
        ? { x: parsed.viewport.x, y: parsed.viewport.y, zoom: parsed.viewport.zoom }
        : null;
    return { version: CANVAS_LAYOUT_VERSION, viewport, snap: typeof parsed.snap === 'boolean' ? parsed.snap : null };
  } catch {
    return base;
  }
}

export const serializeLayout = (layout: Omit<CanvasLayout, 'version'>): string => JSON.stringify({ version: CANVAS_LAYOUT_VERSION, ...layout });

// ───────────── organizar, alinhar, distribuir ─────────────

export const GAP = 32;

/**
 * Organiza em linhas (shelf packing): ordem de leitura atual (y, depois x), quebra de linha pela largura-alvo,
 * sem sobreposição e com resultado determinístico. Tamanhos não mudam.
 */
export function organizePanels(panels: PanelRect[], targetWidth?: number): Map<string, { x: number; y: number }> {
  const ordered = [...panels].sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
  const total = ordered.reduce((sum, panel) => sum + panel.width + GAP, 0);
  const limit = targetWidth ?? Math.max(1200, Math.round(Math.sqrt(total * 1100)));
  const result = new Map<string, { x: number; y: number }>();
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const panel of ordered) {
    if (x > 0 && x + panel.width > limit) {
      x = 0;
      y += rowHeight + GAP;
      rowHeight = 0;
    }
    result.set(panel.id, { x, y });
    x += panel.width + GAP;
    rowHeight = Math.max(rowHeight, panel.height);
  }
  return result;
}

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

export function alignPanels(panels: PanelRect[], mode: AlignMode): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (panels.length < 2) return result;
  const left = Math.min(...panels.map((panel) => panel.x));
  const right = Math.max(...panels.map((panel) => panel.x + panel.width));
  const top = Math.min(...panels.map((panel) => panel.y));
  const bottom = Math.max(...panels.map((panel) => panel.y + panel.height));
  for (const panel of panels) {
    const position = { x: panel.x, y: panel.y };
    if (mode === 'left') position.x = left;
    if (mode === 'right') position.x = right - panel.width;
    if (mode === 'center') position.x = Math.round((left + right) / 2 - panel.width / 2);
    if (mode === 'top') position.y = top;
    if (mode === 'bottom') position.y = bottom - panel.height;
    if (mode === 'middle') position.y = Math.round((top + bottom) / 2 - panel.height / 2);
    result.set(panel.id, position);
  }
  return result;
}

/** Distribui com espaços iguais entre 3+ painéis, preservando o primeiro e o último no eixo. */
export function distributePanels(panels: PanelRect[], axis: 'horizontal' | 'vertical'): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (panels.length < 3) return result;
  const horizontal = axis === 'horizontal';
  const ordered = [...panels].sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
  const size = (panel: PanelRect) => (horizontal ? panel.width : panel.height);
  const start = horizontal ? ordered[0].x : ordered[0].y;
  const last = ordered[ordered.length - 1];
  const end = (horizontal ? last.x : last.y) + size(last);
  const gap = (end - start - ordered.reduce((sum, panel) => sum + size(panel), 0)) / (ordered.length - 1);
  let cursor = start;
  for (const panel of ordered) {
    result.set(panel.id, horizontal ? { x: Math.round(cursor), y: panel.y } : { x: panel.x, y: Math.round(cursor) });
    cursor += size(panel) + gap;
  }
  return result;
}

/** Retângulo envolvente real dos painéis (para enquadrar). */
export function boundsOf(panels: PanelRect[]): { x: number; y: number; width: number; height: number } | null {
  if (panels.length === 0) return null;
  const left = Math.min(...panels.map((panel) => panel.x));
  const top = Math.min(...panels.map((panel) => panel.y));
  const right = Math.max(...panels.map((panel) => panel.x + panel.width));
  const bottom = Math.max(...panels.map((panel) => panel.y + panel.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Posição inicial de um novo painel: primeira posição livre, em grade, perto de uma origem. */
export function findFreeSpot(existing: PanelRect[], size: { width: number; height: number }, origin: { x: number; y: number }): { x: number; y: number } {
  const overlaps = (x: number, y: number) =>
    existing.some((panel) => x < panel.x + panel.width + GAP / 2 && x + size.width + GAP / 2 > panel.x && y < panel.y + panel.height + GAP / 2 && y + size.height + GAP / 2 > panel.y);
  const step = 48;
  for (let ring = 0; ring < 40; ring += 1) {
    for (let dy = -ring; dy <= ring; dy += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const x = Math.round((origin.x + dx * step) / 8) * 8;
        const y = Math.round((origin.y + dy * step) / 8) * 8;
        if (!overlaps(x, y)) return { x, y };
      }
    }
  }
  return origin;
}

// ───────────── histórico (desfazer/refazer) ─────────────

export type History<T> = { past: T[]; present: T; future: T[] };
export const HISTORY_LIMIT = 100;

export const createHistory = <T,>(present: T): History<T> => ({ past: [], present, future: [] });

export function pushHistory<T>(history: History<T>, next: T): History<T> {
  if (JSON.stringify(next) === JSON.stringify(history.present)) return history;
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: [] };
}
export const canUndo = <T,>(history: History<T>): boolean => history.past.length > 0;
export const canRedo = <T,>(history: History<T>): boolean => history.future.length > 0;
export function undoHistory<T>(history: History<T>): History<T> {
  const previous = history.past[history.past.length - 1];
  return previous === undefined ? history : { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}
export function redoHistory<T>(history: History<T>): History<T> {
  const [next, ...rest] = history.future;
  return next === undefined ? history : { past: [...history.past, history.present], present: next, future: rest };
}
