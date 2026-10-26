import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '@cactos-ide/shared-types';
import { TooltipProvider } from '../shared/Tooltip';
import { CanvasEmptyState } from './CanvasEmptyState';
import { CanvasGroupHeader, CanvasRow } from './CanvasSidebarItems';

const ws = (id: string, name: string): Workspace => ({ id, projectId: 'p', name, layout: '{}', createdAt: '', updatedAt: '' });
const siblings = [ws('a', 'Plano'), ws('b', 'Revisão')];

function setup(overrides: Partial<React.ComponentProps<typeof CanvasRow>> = {}) {
  const handlers = { onOpen: vi.fn(), onRename: vi.fn(async () => undefined), onDuplicate: vi.fn(), onDelete: vi.fn() };
  render(<TooltipProvider><CanvasRow workspace={siblings[0]} siblings={siblings} active={false} {...handlers} {...overrides} /></TooltipProvider>);
  return handlers;
}

describe('estado vazio do workspace', () => {
  it('mostra a logo Cactos, a frase e só atalhos reais', () => {
    render(<CanvasEmptyState />);
    expect(screen.getByRole('heading', { name: 'Cactos IDE' })).toBeInTheDocument();
    expect(screen.getByText('Selecione uma ferramenta ou abra um Canvas para começar')).toBeInTheDocument();
    expect(document.querySelector('img')).toHaveAttribute('src', '/brand/cactos-mark-green.png');
    const tips = screen.getByRole('list', { name: 'Atalhos' });
    expect(within(tips).getAllByRole('listitem')).toHaveLength(3);
    expect(within(tips).getByText('Novo terminal')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('CanvasRow / CanvasGroupHeader', () => {
  it('+ do grupo cria um canvas e mostra o contador', () => {
    const onCreate = vi.fn();
    render(<TooltipProvider><CanvasGroupHeader count={2} onCreate={onCreate} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Novo canvas' }));
    expect(onCreate).toHaveBeenCalled();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('indica o canvas ativo e abre ao clicar', () => {
    const handlers = setup({ active: true });
    expect(screen.getByRole('img', { name: 'Canvas ativo' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Plano' }));
    expect(handlers.onOpen).toHaveBeenCalled();
  });

  it('renomeia com Enter, valida duplicado inline e cancela com Esc', async () => {
    const handlers = setup();
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Abrir Plano' }));
    const input = screen.getByLabelText('Novo nome de Plano');
    fireEvent.change(input, { target: { value: 'revisão' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Já existe um canvas');
    expect(handlers.onRename).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '  Planejamento  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(handlers.onRename).toHaveBeenCalledWith('Planejamento'));
    await waitFor(() => expect(screen.queryByLabelText('Novo nome de Plano')).not.toBeInTheDocument());
  });

  it('Esc cancela sem chamar o backend e erro do backend aparece inline', async () => {
    const handlers = setup({ onRename: vi.fn(async () => { throw new Error('Falha ao salvar'); }) });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Abrir Plano' }), { key: 'F2' });
    fireEvent.keyDown(screen.getByLabelText('Novo nome de Plano'), { key: 'Escape' });
    expect(screen.queryByLabelText('Novo nome de Plano')).not.toBeInTheDocument();
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Abrir Plano' }));
    fireEvent.change(screen.getByLabelText('Novo nome de Plano'), { target: { value: 'Outro' } });
    fireEvent.keyDown(screen.getByLabelText('Novo nome de Plano'), { key: 'Enter' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao salvar');
    expect(handlers.onDelete).not.toHaveBeenCalled();
  });

  it('menu oferece renomear, duplicar e excluir', async () => {
    const handlers = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Ações de Plano' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Duplicar' }));
    expect(handlers.onDuplicate).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Ações de Plano' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Excluir/ }));
    expect(handlers.onDelete).toHaveBeenCalled();
  });
});
