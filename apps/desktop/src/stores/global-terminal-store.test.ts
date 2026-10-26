import { beforeEach, describe, expect, it } from 'vitest';
import { clampLauncher, clampRect, defaultLauncher, GLOBAL_TERMINAL_KEY, LAUNCHER_SIZE, useGlobalTerminal, WINDOW_LIMITS } from './global-terminal-store';

const viewport = { width: 1200, height: 800 };

describe('terminal global (estado)', () => {
  beforeEach(() => {
    localStorage.clear();
    useGlobalTerminal.setState({ launcher: null, rect: null, minimized: false, open: false, host: 'local', live: false, generation: 0 });
  });

  it('mantém o botão sempre dentro da janela, em qualquer posição', () => {
    expect(clampLauncher({ right: -50, bottom: -50 }, viewport)).toEqual({ right: WINDOW_LIMITS.margin, bottom: WINDOW_LIMITS.margin });
    const far = clampLauncher({ right: 9999, bottom: 9999 }, viewport);
    expect(far.right).toBe(viewport.width - LAUNCHER_SIZE - WINDOW_LIMITS.margin);
    expect(far.bottom).toBe(viewport.height - LAUNCHER_SIZE - WINDOW_LIMITS.margin);
    expect(defaultLauncher(400)).toEqual({ right: 416, bottom: 140 });
  });

  it('limita tamanho mínimo e posição do painel flutuante', () => {
    const tiny = clampRect({ x: -20, y: -20, width: 10, height: 10 }, viewport);
    expect(tiny.width).toBe(WINDOW_LIMITS.minWidth);
    expect(tiny.height).toBe(WINDOW_LIMITS.minHeight);
    expect(tiny.x).toBe(WINDOW_LIMITS.margin);
    const outside = clampRect({ x: 5000, y: 5000, width: 640, height: 360 }, viewport);
    expect(outside.x + outside.width).toBeLessThanOrEqual(viewport.width - WINDOW_LIMITS.margin);
    expect(outside.y + outside.height).toBeLessThanOrEqual(viewport.height - WINDOW_LIMITS.margin);
  });

  it('abre, minimiza (sem encerrar) e fecha; só posição/tamanho/minimizado persistem, nunca o host remoto', () => {
    const store = useGlobalTerminal.getState();
    store.toggle();
    expect(useGlobalTerminal.getState()).toMatchObject({ open: true, minimized: false });
    store.setLive(true);
    useGlobalTerminal.getState().toggle();
    expect(useGlobalTerminal.getState()).toMatchObject({ open: true, minimized: true, live: true });
    useGlobalTerminal.getState().setHost('ssh-1');
    useGlobalTerminal.getState().setLauncher({ right: 100, bottom: 120 });
    const saved = JSON.parse(localStorage.getItem(GLOBAL_TERMINAL_KEY)!);
    expect(saved).toEqual({ launcher: { right: 100, bottom: 120 }, rect: null, minimized: true });
    expect(saved.host).toBeUndefined();
    useGlobalTerminal.getState().closeWindow();
    expect(useGlobalTerminal.getState()).toMatchObject({ open: false, host: 'local', live: false });
  });

  it('trocar de host ou reiniciar força uma nova sessão (geração)', () => {
    const before = useGlobalTerminal.getState().generation;
    useGlobalTerminal.getState().setHost('ssh-1');
    useGlobalTerminal.getState().restart();
    expect(useGlobalTerminal.getState().generation).toBe(before + 2);
  });
});
