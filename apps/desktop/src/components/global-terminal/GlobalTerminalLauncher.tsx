import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { SquareTerminal } from 'lucide-react';
import { formatShortcut } from '../../lib/platform';
import { useLayoutStore } from '../../stores/layout-store';
import { clampLauncher, defaultLauncher, LAUNCHER_SIZE, useGlobalTerminal } from '../../stores/global-terminal-store';
import { Tooltip } from '../shared/Tooltip';

const DRAG_THRESHOLD = 4;
const KEY_STEP = 16;

/** Botão flutuante e arrastável que abre o terminal global. A posição é persistida e mantida dentro da janela. */
export function GlobalTerminalLauncher() {
  const { launcher, setLauncher, toggle, open, minimized, live } = useGlobalTerminal();
  const { rightOpen, rightWidth } = useLayoutStore();
  const effective = launcher ?? defaultLauncher(rightOpen ? rightWidth : 0);
  const [position, setPosition] = useState(effective);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ startX: number; startY: number; right: number; bottom: number; moved: boolean } | null>(null);

  const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => setPosition(clampLauncher(effective, viewport())), [effective.right, effective.bottom]);  
  useEffect(() => {
    const onResize = () => setPosition((current) => clampLauncher(current, viewport()));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startY: event.clientY, right: position.right, bottom: position.bottom, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (!state) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    state.moved = true;
    setDragging(true);
    setPosition(clampLauncher({ right: state.right - dx, bottom: state.bottom - dy }, viewport()));
  };
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    drag.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (state?.moved) setLauncher(position);
    else if (state) toggle();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // Alternativa por teclado ao arraste: Shift + setas move o botão.
    const delta = { ArrowLeft: [KEY_STEP, 0], ArrowRight: [-KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP] }[event.key];
    if (event.shiftKey && delta) {
      event.preventDefault();
      setLauncher(clampLauncher({ right: position.right + delta[0], bottom: position.bottom + delta[1] }, viewport()));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle();
    }
  };

  const visible = open && !minimized;
  return (
    <Tooltip label={visible ? 'Minimizar terminal global' : 'Terminal global'} shortcut={formatShortcut('Mod', 'Shift', 'T')} side="left">
      <button
        type="button"
        className="cx-gt-launcher"
        style={{ right: position.right, bottom: position.bottom, width: LAUNCHER_SIZE, height: LAUNCHER_SIZE }}
        data-open={visible || undefined}
        data-dragging={dragging || undefined}
        aria-label="Terminal global"
        aria-expanded={visible}
        aria-description="Arraste para mover; Shift com as setas move pelo teclado"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { drag.current = null; setDragging(false); }}
        onKeyDown={onKeyDown}
      >
        <SquareTerminal size={18} aria-hidden />
        {live && <i className="cx-gt-live" aria-label="Sessão em execução" role="img" />}
      </button>
    </Tooltip>
  );
}
