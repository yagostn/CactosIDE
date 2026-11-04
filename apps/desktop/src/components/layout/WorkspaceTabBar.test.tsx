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

  it('renderiza toda ferramenta (inclusive o log de execução) sem derrubar a barra', () => {
    const tools = ['tasks', 'agents', 'workflows', 'debug', 'browser', 'notes', 'logs', 'exec'] as const;
    const toolTabs: WorkspaceTab[] = tools.map((tool) => ({ id: `tool-${tool}`, kind: 'tool', tool, projectId: 'p', workspaceId: null, title: `Ferramenta ${tool}` }));
    render(
      <TooltipProvider>
        <WorkspaceTabBar tabs={toolTabs} activeTabId="tool-exec" canCreate onSelect={vi.fn()} onClose={vi.fn()} onReorder={vi.fn()} onCreate={vi.fn()} />
      </TooltipProvider>,
    );
    expect(screen.getAllByRole('tab')).toHaveLength(tools.length);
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

  describe('reordenar arrastando', () => {
    const three: WorkspaceTab[] = [
      { id: 'a', kind: 'chat', projectId: 'p', workspaceId: null, title: 'A' },
      { id: 'b', kind: 'terminal', projectId: 'p', workspaceId: null, title: 'B' },
      { id: 'c', kind: 'canvas', projectId: 'p', workspaceId: null, title: 'C' },
    ];
    const mount = () => {
      const handlers = { onSelect: vi.fn(), onClose: vi.fn(), onReorder: vi.fn(), onCreate: vi.fn() };
      render(<TooltipProvider><WorkspaceTabBar tabs={three} activeTabId="a" canCreate {...handlers} /></TooltipProvider>);
      const cells = Array.from(document.querySelectorAll<HTMLElement>('.cx-tab'));
      cells.forEach((cell, index) => { cell.getBoundingClientRect = () => ({ left: index * 100, width: 100, right: index * 100 + 100, top: 0, bottom: 30, height: 30, x: index * 100, y: 0, toJSON: () => ({}) }); });
      return { handlers, cells };
    };

    it('arrastar a aba para a direita/esquerda chama onReorder com antes/depois', () => {
      const { handlers, cells } = mount();
      fireEvent.pointerDown(cells[0], { button: 0, clientX: 50, clientY: 10, pointerId: 1 });
      fireEvent.pointerMove(cells[0], { clientX: 260, clientY: 10, pointerId: 1 });
      expect(cells[2]).toHaveAttribute('data-drop', 'after');
      fireEvent.pointerUp(cells[0], { clientX: 260, clientY: 10, pointerId: 1 });
      expect(handlers.onReorder).toHaveBeenCalledWith('a', 'c', 'after');
      fireEvent.pointerDown(cells[2], { button: 0, clientX: 250, clientY: 10, pointerId: 2 });
      fireEvent.pointerMove(cells[2], { clientX: 120, clientY: 10, pointerId: 2 });
      fireEvent.pointerUp(cells[2], { clientX: 120, clientY: 10, pointerId: 2 });
      expect(handlers.onReorder).toHaveBeenLastCalledWith('c', 'b', 'before');
    });

    it('um clique (ou movimento pequeno) seleciona a aba e não reordena; depois de arrastar o clique é ignorado', () => {
      const { handlers, cells } = mount();
      fireEvent.pointerDown(cells[1], { button: 0, clientX: 150, clientY: 10, pointerId: 1 });
      fireEvent.pointerMove(cells[1], { clientX: 152, clientY: 10, pointerId: 1 });
      fireEvent.pointerUp(cells[1], { clientX: 152, clientY: 10, pointerId: 1 });
      fireEvent.click(screen.getByRole('tab', { name: 'B' }));
      expect(handlers.onSelect).toHaveBeenCalledWith('b');
      expect(handlers.onReorder).not.toHaveBeenCalled();
      handlers.onSelect.mockClear();
      fireEvent.pointerDown(cells[0], { button: 0, clientX: 50, clientY: 10, pointerId: 2 });
      fireEvent.pointerMove(cells[0], { clientX: 160, clientY: 10, pointerId: 2 });
      fireEvent.pointerUp(cells[0], { clientX: 160, clientY: 10, pointerId: 2 });
      fireEvent.click(screen.getByRole('tab', { name: 'A' }));
      expect(handlers.onSelect).not.toHaveBeenCalled();
    });

    it('Alt+setas movem a aba com o teclado; setas sozinhas continuam só navegando', () => {
      const { handlers, cells } = mount();
      fireEvent.keyDown(cells[1], { key: 'ArrowRight', altKey: true });
      expect(handlers.onReorder).toHaveBeenCalledWith('b', 'c', 'after');
      handlers.onReorder.mockClear();
      fireEvent.keyDown(cells[1], { key: 'ArrowRight' });
      expect(handlers.onReorder).not.toHaveBeenCalled();
    });
  });
});
