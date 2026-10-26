import { useRef, useState } from 'react';
import { useReactFlow, useViewport, type Node } from '@xyflow/react';
import { MAX_STROKE_POINTS, STROKE_COLORS, STROKE_WIDTHS, parseStroke, pathOf, simplifyPoints } from './nodes/DrawingNode';

export type DrawOptions = { color: string; width: number; eraser: boolean };
export const DEFAULT_DRAW: DrawOptions = { color: STROKE_COLORS[0], width: STROKE_WIDTHS[1], eraser: false };

type Props = {
  options: DrawOptions;
  nodes: Node[];
  onStroke: (stroke: { position: { x: number; y: number }; width: number; height: number; data: Record<string, unknown> }) => void;
  onErase: (ids: string[]) => void;
  /** Linhas que a borracha já tocou (ainda não apagadas): a tela as esmaece como prévia. */
  onErasePreview?: (ids: string[]) => void;
};

const PAD = 8;

/** Distância de um ponto a uma polilinha (em coordenadas do canvas). */
function hits(points: Array<[number, number]>, origin: { x: number; y: number }, at: { x: number; y: number }, radius: number): boolean {
  return points.some(([x, y]) => Math.hypot(origin.x + x - at.x, origin.y + y - at.y) <= radius);
}

/**
 * Camada de desenho: captura o ponteiro SÓ no modo Desenhar (por isso rolar/mover/selecionar texto nos
 * outros modos não risca nada). Coordenadas em espaço do canvas, então pan/zoom mantêm o alinhamento.
 */
export function DrawingLayer({ options, nodes, onStroke, onErase, onErasePreview }: Props) {
  const { screenToFlowPosition } = useReactFlow();
  const { zoom } = useViewport();
  const [live, setLive] = useState<Array<[number, number]> | null>(null);
  const points = useRef<Array<[number, number]>>([]);
  const erased = useRef(new Set<string>());
  const active = useRef(false);

  const flowPoint = (event: React.PointerEvent) => screenToFlowPosition({ x: event.clientX, y: event.clientY });

  const eraseAt = (at: { x: number; y: number }) => {
    for (const node of nodes) {
      if (node.data?.kind !== 'drawing' || erased.current.has(node.id)) continue;
      const stroke = parseStroke(node.data);
      if (stroke && hits(stroke.points, node.position, at, 10 / Math.max(zoom, 0.1) + stroke.width)) erased.current.add(node.id);
    }
    onErasePreview?.([...erased.current]);
  };

  const down = (event: React.PointerEvent<HTMLDivElement>) => {
    // Só riscar quando o clique é na camada de desenho: botões e barras por cima nunca desenham.
    if (event.button !== 0 || event.target !== event.currentTarget) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    active.current = true;
    const at = flowPoint(event);
    if (options.eraser) {
      erased.current = new Set();
      eraseAt(at);
      return;
    }
    points.current = [[at.x, at.y]];
    setLive([[at.x, at.y]]);
  };
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!active.current) return;
    const at = flowPoint(event);
    if (options.eraser) return eraseAt(at);
    if (points.current.length >= MAX_STROKE_POINTS) return;
    points.current.push([at.x, at.y]);
    setLive([...points.current]);
  };
  const up = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!active.current) return;
    active.current = false;
    event.currentTarget.releasePointerCapture(event.pointerId);
    if (options.eraser) {
      const ids = [...erased.current];
      erased.current = new Set();
      onErasePreview?.([]);
      if (ids.length) onErase(ids);
      return;
    }
    const raw = simplifyPoints(points.current);
    points.current = [];
    setLive(null);
    if (raw.length === 0) return;
    const minX = Math.min(...raw.map((point) => point[0]));
    const minY = Math.min(...raw.map((point) => point[1]));
    const maxX = Math.max(...raw.map((point) => point[0]));
    const maxY = Math.max(...raw.map((point) => point[1]));
    const relative = raw.map(([x, y]): [number, number] => [Math.round((x - minX + PAD) * 10) / 10, Math.round((y - minY + PAD) * 10) / 10]);
    onStroke({
      position: { x: Math.round(minX - PAD), y: Math.round(minY - PAD) },
      width: Math.max(8, Math.ceil(maxX - minX + PAD * 2)),
      height: Math.max(8, Math.ceil(maxY - minY + PAD * 2)),
      data: { points: relative, color: options.color, strokeWidth: options.width },
    });
  };

  // Rastro em andamento, desenhado em coordenadas de tela a partir dos pontos do canvas.
  const trail = live ? live.map(([x, y]) => flowToScreen(x, y)) : null;
  function flowToScreen(x: number, y: number): [number, number] {
    const viewportEl = document.querySelector('.react-flow__viewport') as HTMLElement | null;
    const wrapper = document.querySelector('.cv-board') as HTMLElement | null;
    if (!viewportEl || !wrapper) return [x, y];
    const matrix = new DOMMatrixReadOnly(getComputedStyle(viewportEl).transform);
    return [x * matrix.a + matrix.e, y * matrix.d + matrix.f];
  }

  return (
    <div className="cv-draw-layer" data-eraser={options.eraser || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} role="application" aria-label={options.eraser ? 'Borracha: arraste sobre os traços para apagar' : 'Desenhar: arraste para riscar'}>
      {trail && (
        <svg className="cv-draw-trail" aria-hidden>
          <path d={pathOf(trail)} fill="none" stroke={options.color} strokeWidth={options.width * zoom} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </div>
  );
}
