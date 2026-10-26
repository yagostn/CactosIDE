import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

type ResizeHandleProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  /** -1 quando o painel cresce para a esquerda (painel direito). */
  direction?: 1 | -1;
  onChange: (value: number) => void;
  onReset?: () => void;
};

const KEYBOARD_STEP = 16;

/** Divisor vertical redimensionável por ponteiro e teclado (WAI-ARIA window splitter). */
export function ResizeHandle({ label, value, min, max, direction = 1, onChange, onReset }: ResizeHandleProps) {
  const drag = useRef<{ startX: number; startValue: number } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startValue: value };
    document.body.classList.add('cx-resizing');
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const delta = (event.clientX - drag.current.startX) * direction;
    onChange(Math.min(max, Math.max(min, drag.current.startValue + delta)));
  };
  const stop = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    document.body.classList.remove('cx-resizing');
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const grow = direction === 1 ? 'ArrowRight' : 'ArrowLeft';
    const shrink = direction === 1 ? 'ArrowLeft' : 'ArrowRight';
    if (event.key === grow) onChange(Math.min(max, value + KEYBOARD_STEP));
    else if (event.key === shrink) onChange(Math.max(min, value - KEYBOARD_STEP));
    else if (event.key === 'Home') onChange(min);
    else if (event.key === 'End') onChange(max);
    else return;
    event.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      className="cx-resize-handle"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
