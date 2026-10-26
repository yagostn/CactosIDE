import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { TooltipProvider } from '../shared/Tooltip';
import { WorkspaceTabBar } from './WorkspaceTabBar';

const tabs: WorkspaceTab[] = [
  { id: 't1', kind: 'terminal', projectId: 'p', workspaceId: null, title: 'zsh · alpha', live: true },
  { id: 'f1', kind: 'file', projectId: 'p', workspaceId: null, title: 'app.tsx', path: 'src/app.tsx', dirty: true },
];

function setup() {
  const handlers = { onSelect: vi.fn(), onClose: vi.fn(), onReorder: vi.fn(), onCreate: vi.fn() };
  render(
    <TooltipProvider>
      <WorkspaceTabBar tabs={tabs} activeTabId="t1" canCreate {...handlers} />
    </TooltipProvider>,
  );
  return handlers;
}

describe('WorkspaceTabBar', () => {
  it('expõe abas acessíveis com indicadores de sessão viva e alteração não salva', () => {
    setup();
    expect(screen.getByRole('tab', { name: /zsh · alpha/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Alterações não salvas')).toBeInTheDocument();
    expect(screen.getByLabelText('Sessão em execução')).toBeInTheDocument();
  });

  it('seleciona, fecha e cria abas', () => {
    const handlers = setup();
    fireEvent.click(screen.getByRole('tab', { name: /app.tsx/ }));
    expect(handlers.onSelect).toHaveBeenCalledWith('f1');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar app.tsx' }));
    expect(handlers.onClose).toHaveBeenCalledWith('f1');
    fireEvent.click(screen.getByRole('button', { name: 'Nova aba' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Chat' }));
    expect(handlers.onCreate).toHaveBeenCalledWith('chat');
  });

  it('fecha com clique do meio e navega com setas', () => {
    const handlers = setup();
    fireEvent(screen.getByRole('tab', { name: /app.tsx/ }).parentElement!, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(handlers.onClose).toHaveBeenCalledWith('f1');
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' });
    expect(handlers.onSelect).toHaveBeenCalledWith('f1');
  });
});
