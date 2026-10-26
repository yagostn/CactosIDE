import type { NodeProps } from '@xyflow/react';

export type StrokeData = { points: Array<[number, number]>; color: string; width: number };
export const STROKE_COLORS = ['#ef4444', '#f59e0b', '#10ad78', '#3b82f6', '#a855f7', '#e8eaed'] as const;
export const STROKE_WIDTHS = [2, 4, 8] as const;
export const MAX_STROKE_POINTS = 4000;

export function parseStroke(data: Record<string, unknown>): StrokeData | null {
  const points = data.points;
  if (!Array.isArray(points) || points.length < 1) return null;
  const clean = points
    .filter((point): point is [number, number] => Array.isArray(point) && point.length === 2 && point.every((value) => typeof value === 'number' && Number.isFinite(value)))
    .slice(0, MAX_STROKE_POINTS);
  if (clean.length === 0) return null;
  const color = typeof data.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(data.color) ? data.color : '#ef4444';
  const width = typeof data.strokeWidth === 'number' && data.strokeWidth >= 1 && data.strokeWidth <= 24 ? data.strokeWidth : 4;
  return { points: clean, color, width };
}

/** Reduz pontos mantendo a forma (distância mínima entre amostras), para traços leves no banco. */
export function simplifyPoints(points: Array<[number, number]>, minDistance = 1.5): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) >= minDistance) out.push(point);
  }
  const final = points[points.length - 1];
  if (final && out[out.length - 1] !== final) out.push(final);
  return out.slice(0, MAX_STROKE_POINTS);
}

export function pathOf(points: Array<[number, number]>): string {
  if (points.length === 1) return `M ${points[0][0]} ${points[0][1]} l 0.01 0`;
  return points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
}

/** Traço livre. Os pontos são relativos ao canto do nó, então pan/zoom/mover mantêm o alinhamento. */
export function DrawingNode({ data, selected, width, height }: NodeProps) {
  const stroke = parseStroke(data);
  if (!stroke) return null;
  return (
    <div className="cv-drawing" data-selected={selected || undefined}>
      <svg width={width ?? 10} height={height ?? 10} viewBox={`0 0 ${width ?? 10} ${height ?? 10}`} role="img" aria-label="Desenho livre">
        <path d={pathOf(stroke.points)} fill="none" stroke={stroke.color} strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}
