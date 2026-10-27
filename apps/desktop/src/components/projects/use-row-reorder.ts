import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { moveId, nudgeId } from '../../lib/project-order';

type Placement = 'before' | 'after';
type Drop = { id: string; placement: Placement } | null;
export type ReorderInfo = { id: string; targetId: string; placement: Placement };

type Options = {
  /** 'y' para listas verticais (projetos), 'x' para abas. */
  axis?: 'x' | 'y';
  /** Distância em px para começar a arrastar; abaixo disso é um clique normal. */
  threshold?: number;
};

/**
 * Reordenar arrastando (ponteiro, não HTML5 DnD: no Tauri o arrastar nativo é interceptado pelo sistema) e pelo
 * teclado (↑/↓ ou ←/→). `ids` é a ordem atual; `onReorder` recebe a nova ordem e o movimento feito.
 * A captura do ponteiro só começa depois do limiar, para cliques em botões internos continuarem funcionando.
 */
export function useRowReorder(ids: string[], onReorder: (next: string[], info: ReorderInfo | null) => void, { axis = 'y', threshold = 0 }: Options = {}) {
  const rows = useRef(new Map<string, HTMLElement>());
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop>(null);
  const dropRef = useRef<Drop>(null);
  const start = useRef<{ id: string; x: number; y: number } | null>(null);
  const active = useRef<string | null>(null);
  const suppressClick = useRef(false);

  const register = useCallback((id: string) => (node: HTMLElement | null) => {
    if (node) rows.current.set(id, node);
    else rows.current.delete(id);
  }, []);

  const target = (point: number, self: string): Drop => {
    let best: Drop = null;
    for (const id of ids) {
      if (id === self) continue;
      const rect = rows.current.get(id)?.getBoundingClientRect();
      if (!rect) continue;
      const middle = axis === 'x' ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
      if (point < middle) return { id, placement: 'before' };
      best = { id, placement: 'after' };
    }
    return best;
  };

  const reset = () => {
    start.current = null;
    active.current = null;
    dropRef.current = null;
    setDragging(null);
    setDrop(null);
  };

  const handleProps = (id: string) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      start.current = { id, x: event.clientX, y: event.clientY };
      suppressClick.current = false;
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const origin = start.current;
      if (!origin || origin.id !== id) return;
      if (active.current !== id) {
        if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < threshold) return;
        active.current = id;
        setDragging(id);
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }
      const next = target(axis === 'x' ? event.clientX : event.clientY, id);
      dropRef.current = next;
      setDrop(next);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const wasActive = active.current === id;
      const finalDrop = dropRef.current;
      if (wasActive) {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        suppressClick.current = true;
      }
      reset();
      if (wasActive && finalDrop) onReorder(moveId(ids, id, finalDrop.id, finalDrop.placement), { id, targetId: finalDrop.id, placement: finalDrop.placement });
    },
    onPointerCancel: reset,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
      const forward = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
      if (event.key !== back && event.key !== forward) return;
      // Em abas, mover exige Alt para não competir com a navegação por setas entre abas.
      if (axis === 'x' && !event.altKey) return;
      event.preventDefault();
      const next = nudgeId(ids, id, event.key === back ? -1 : 1);
      if (next !== ids) {
        const index = next.indexOf(id);
        onReorder(next, { id, targetId: event.key === back ? next[index + 1] : next[index - 1], placement: event.key === back ? 'before' : 'after' });
      }
    },
  });

  /** Depois de arrastar, o navegador ainda dispara um clique: use para ignorá-lo uma vez. */
  const consumeClick = () => {
    const was = suppressClick.current;
    suppressClick.current = false;
    return was;
  };

  return { register, handleProps, dragging, drop, consumeClick };
}
