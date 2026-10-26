import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useGlobalTerminal } from '../../stores/global-terminal-store';
import { TooltipProvider } from '../shared/Tooltip';
import { GlobalTerminalLauncher } from './GlobalTerminalLauncher';

const setup = () => render(<TooltipProvider><GlobalTerminalLauncher /></TooltipProvider>);

describe('GlobalTerminalLauncher', () => {
  beforeEach(() => {
    localStorage.clear();
    useGlobalTerminal.setState({ launcher: null, rect: null, minimized: false, open: false, host: 'local', live: false, generation: 0 });
  });

  it('clique simples alterna o terminal global', () => {
    setup();
    const button = screen.getByRole('button', { name: 'Terminal global' });
    fireEvent.pointerDown(button, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(button, { clientX: 101, clientY: 100, pointerId: 1 });
    expect(useGlobalTerminal.getState().open).toBe(true);
    fireEvent.pointerDown(button, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(button, { clientX: 100, clientY: 100, pointerId: 1 });
    expect(useGlobalTerminal.getState().minimized).toBe(true);
  });

  it('arrastar move e persiste a posição sem abrir o terminal', () => {
    setup();
    const button = screen.getByRole('button', { name: 'Terminal global' });
    fireEvent.pointerDown(button, { button: 0, clientX: 500, clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(button, { clientX: 450, clientY: 440, pointerId: 1 });
    fireEvent.pointerUp(button, { clientX: 450, clientY: 440, pointerId: 1 });
    expect(useGlobalTerminal.getState().open).toBe(false);
    const saved = useGlobalTerminal.getState().launcher!;
    expect(saved.right).toBeGreaterThan(16);
    expect(JSON.parse(localStorage.getItem('cactos-ide.global-terminal.v1')!).launcher).toEqual(saved);
  });

  it('é operável pelo teclado: Enter abre; Shift+setas move', () => {
    setup();
    const button = screen.getByRole('button', { name: 'Terminal global' });
    fireEvent.keyDown(button, { key: 'ArrowLeft', shiftKey: true });
    const moved = useGlobalTerminal.getState().launcher!;
    expect(moved.right).toBeGreaterThan(16);
    fireEvent.keyDown(button, { key: 'Enter' });
    expect(useGlobalTerminal.getState().open).toBe(true);
    expect(button).toHaveAttribute('aria-expanded', 'true');
  });

  it('indica sessão em execução', () => {
    useGlobalTerminal.setState({ live: true });
    setup();
    expect(screen.getByRole('img', { name: 'Sessão em execução' })).toBeInTheDocument();
  });
});
