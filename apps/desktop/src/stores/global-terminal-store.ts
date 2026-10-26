import { create } from 'zustand';
import { readJson, writeJson } from '../lib/safe-storage';

export const GLOBAL_TERMINAL_KEY = 'cactos-ide.global-terminal.v1';

export type Offset = { right: number; bottom: number };
export type WindowRect = { x: number; y: number; width: number; height: number };

export const WINDOW_LIMITS = { minWidth: 360, minHeight: 220, defaultWidth: 640, defaultHeight: 360, margin: 8 } as const;
export const LAUNCHER_SIZE = 40;
/** Padrão: canto inferior direito da área central (fora do painel direito), acima da barra de status. */
export const defaultLauncher = (rightPanelWidth: number): Offset => ({ right: 16 + rightPanelWidth, bottom: 140 });

/** `launcher = null`: ainda não foi movido; a posição padrão é calculada pela interface. */
type Persisted = { launcher: Offset | null; rect: WindowRect | null; minimized: boolean };
type State = Persisted & {
  open: boolean;
  /** 'local' ou id de uma conexão SSH escolhida explicitamente (nunca persistido). */
  host: string;
  live: boolean;
  /** Incrementa para forçar uma nova sessão. */
  generation: number;
};
type Store = State & {
  setLauncher: (offset: Offset) => void;
  setRect: (rect: WindowRect) => void;
  toggle: () => void;
  openWindow: () => void;
  closeWindow: () => void;
  setMinimized: (minimized: boolean) => void;
  setHost: (host: string) => void;
  setLive: (live: boolean) => void;
  restart: () => void;
};

export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/** Mantém o botão inteiro dentro da janela da IDE. */
export function clampLauncher(offset: Offset, viewport: { width: number; height: number }): Offset {
  return {
    right: clamp(offset.right, WINDOW_LIMITS.margin, viewport.width - LAUNCHER_SIZE - WINDOW_LIMITS.margin),
    bottom: clamp(offset.bottom, WINDOW_LIMITS.margin, viewport.height - LAUNCHER_SIZE - WINDOW_LIMITS.margin),
  };
}

/** Mantém o painel flutuante visível e com tamanho mínimo útil. */
export function clampRect(rect: WindowRect, viewport: { width: number; height: number }): WindowRect {
  const width = clamp(rect.width, WINDOW_LIMITS.minWidth, viewport.width - WINDOW_LIMITS.margin * 2);
  const height = clamp(rect.height, WINDOW_LIMITS.minHeight, viewport.height - WINDOW_LIMITS.margin * 2);
  return {
    width,
    height,
    x: clamp(rect.x, WINDOW_LIMITS.margin, viewport.width - width - WINDOW_LIMITS.margin),
    y: clamp(rect.y, WINDOW_LIMITS.margin, viewport.height - height - WINDOW_LIMITS.margin),
  };
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
function load(): Persisted {
  const saved = readJson<Partial<Persisted>>(GLOBAL_TERMINAL_KEY, {}, (value): value is Partial<Persisted> => typeof value === 'object' && value !== null);
  const launcher = saved.launcher && isNumber(saved.launcher.right) && isNumber(saved.launcher.bottom) ? saved.launcher : null;
  const rect = saved.rect && [saved.rect.x, saved.rect.y, saved.rect.width, saved.rect.height].every(isNumber) ? saved.rect : null;
  return { launcher, rect, minimized: saved.minimized === true };
}

export const useGlobalTerminal = create<Store>((set, get) => {
  const persist = () => {
    const { launcher, rect, minimized } = get();
    writeJson(GLOBAL_TERMINAL_KEY, { launcher, rect, minimized });
  };
  return {
    ...load(),
    open: false,
    host: 'local',
    live: false,
    generation: 0,
    setLauncher: (launcher) => { set({ launcher }); persist(); },
    setRect: (rect) => { set({ rect }); persist(); },
    toggle: () => {
      const { open, minimized } = get();
      if (!open) set({ open: true, minimized: false });
      else set({ minimized: !minimized });
      persist();
    },
    openWindow: () => { set({ open: true, minimized: false }); persist(); },
    closeWindow: () => { set({ open: false, minimized: false, live: false, host: 'local' }); persist(); },
    setMinimized: (minimized) => { set({ minimized }); persist(); },
    setHost: (host) => set({ host, live: false, generation: get().generation + 1 }),
    setLive: (live) => set({ live }),
    restart: () => set({ generation: get().generation + 1, live: false }),
  };
});
