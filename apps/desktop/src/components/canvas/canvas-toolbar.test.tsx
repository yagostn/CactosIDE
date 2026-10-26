import { fireEvent, render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../shared/Tooltip';
import { CanvasToolbar, type CanvasTool } from './CanvasToolbar';
import { DEFAULT_DRAW } from './DrawingLayer';

function setup(tool: CanvasTool, extra: { onUndo?: () => void; onRedo?: () => void; canUndo?: boolean; canRedo?: boolean; onDraw?: () => void } = {}) {
  const onTool = vi.fn();
  render(
    <ReactFlowProvider>
      <TooltipProvider>
        <CanvasToolbar tool={tool} onTool={onTool} onChoose={vi.fn()} unavailable={{}} onOrganize={vi.fn()} onFit={vi.fn()} onUndo={extra.onUndo ?? vi.fn()} onRedo={extra.onRedo ?? vi.fn()} canUndo={extra.canUndo ?? false} canRedo={extra.canRedo ?? false} draw={DEFAULT_DRAW} onDraw={extra.onDraw ?? vi.fn()} snapToGrid minimap onSettings={vi.fn()} hasNodes />
      </TooltipProvider>
    </ReactFlowProvider>,
  );
  return onTool;
}

describe('toolbar do Canvas: ferramenta Mão', () => {
  it('o botão + vem primeiro, antes de Selecionar e Mão', () => {
    setup('select');
    const names = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));
    expect(names.slice(0, 3)).toEqual(['Adicionar painel', 'Selecionar', 'Mão: arrastar o canvas']);
  });

  it('oferece Selecionar e Mão (arrastar o canvas) e troca de ferramenta', () => {
    const onTool = setup('select');
    expect(screen.getByRole('button', { name: 'Selecionar' })).toHaveAttribute('aria-pressed', 'true');
    const hand = screen.getByRole('button', { name: 'Mão: arrastar o canvas' });
    expect(hand).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(hand);
    expect(onTool).toHaveBeenCalledWith('hand');
  });

  it('com a Mão ativa ela fica marcada e Selecionar volta ao modo normal', () => {
    const onTool = setup('hand');
    expect(screen.getByRole('button', { name: 'Mão: arrastar o canvas' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar' }));
    expect(onTool).toHaveBeenCalledWith('select');
  });
});

describe('barra de desenho', () => {
  it('permite desfazer/refazer traços, apagar linhas e concluir', () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    const onDraw = vi.fn();
    const onTool = setup('draw', { onUndo, onRedo, canUndo: true, canRedo: true, onDraw });
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer traço' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refazer traço' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Borracha: apagar linhas' }));
    expect(onDraw).toHaveBeenCalledWith(expect.objectContaining({ eraser: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Concluir desenho' }));
    expect(onTool).toHaveBeenCalledWith('select');
  });

  it('desfazer fica desabilitado sem histórico', () => {
    setup('draw');
    expect(screen.getByRole('button', { name: 'Desfazer traço' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Refazer traço' })).toBeDisabled();
  });
});
