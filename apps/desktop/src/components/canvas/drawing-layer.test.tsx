import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Node } from '@xyflow/react';
import { DEFAULT_DRAW, DrawingLayer } from './DrawingLayer';

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  useReactFlow: () => ({ screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }) }),
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
}));

const stroke = (id: string, x: number, y: number, points: Array<[number, number]>): Node => ({ id, type: 'canvas', position: { x, y }, data: { kind: 'drawing', points, color: '#ef4444', strokeWidth: 4 } });
const layer = () => screen.getByRole('application');
const pointer = (type: string, x: number, y: number) => fireEvent(layer(), Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), { pointerId: 1 }));

describe('camada de desenho', () => {
  for (const name of ['setPointerCapture', 'releasePointerCapture']) Object.defineProperty(Element.prototype, name, { value: vi.fn(), configurable: true, writable: true });

  it('um traço vira um painel com pontos relativos ao canto e a cor/espessura escolhidas', () => {
    const onStroke = vi.fn();
    render(<DrawingLayer options={{ ...DEFAULT_DRAW, color: '#3b82f6', width: 8 }} nodes={[]} onStroke={onStroke} onErase={vi.fn()} />);
    pointer('pointerdown', 100, 200);
    pointer('pointermove', 140, 230);
    pointer('pointermove', 180, 210);
    pointer('pointerup', 180, 210);
    expect(onStroke).toHaveBeenCalledTimes(1);
    const { position, width, height, data } = onStroke.mock.calls[0][0];
    expect(position).toEqual({ x: 92, y: 192 });
    expect(width).toBe(96);
    expect(height).toBe(46);
    expect(data).toMatchObject({ color: '#3b82f6', strokeWidth: 8 });
    expect((data.points as number[][])[0]).toEqual([8, 8]);
  });

  it('a borracha apaga só as linhas tocadas, em um único passo, e não desenha', () => {
    const onStroke = vi.fn();
    const onErase = vi.fn();
    const nodes = [stroke('perto', 100, 100, [[0, 0], [50, 0]]), stroke('longe', 500, 500, [[0, 0], [50, 0]])];
    render(<DrawingLayer options={{ ...DEFAULT_DRAW, eraser: true }} nodes={nodes} onStroke={onStroke} onErase={onErase} />);
    pointer('pointerdown', 120, 100);
    pointer('pointermove', 140, 101);
    pointer('pointerup', 140, 101);
    expect(onErase).toHaveBeenCalledTimes(1);
    expect(onErase).toHaveBeenCalledWith(['perto']);
    expect(onStroke).not.toHaveBeenCalled();
  });

  it('cliques que começam fora da camada (botões da toolbar por cima) nunca riscam', () => {
    const onStroke = vi.fn();
    render(<div><DrawingLayer options={DEFAULT_DRAW} nodes={[]} onStroke={onStroke} onErase={vi.fn()} /><button type="button">Cor</button></div>);
    const button = screen.getByRole('button', { name: 'Cor' });
    fireEvent(button, Object.assign(new MouseEvent('pointerdown', { bubbles: true, clientX: 50, clientY: 50, button: 0 }), { pointerId: 1 }));
    fireEvent(button, Object.assign(new MouseEvent('pointermove', { bubbles: true, clientX: 90, clientY: 90 }), { pointerId: 1 }));
    fireEvent(button, Object.assign(new MouseEvent('pointerup', { bubbles: true, clientX: 90, clientY: 90 }), { pointerId: 1 }));
    expect(onStroke).not.toHaveBeenCalled();
    // um toque na própria camada ainda desenha
    const layerEl = screen.getByRole('application');
    fireEvent(layerEl, Object.assign(new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10, button: 0 }), { pointerId: 1 }));
    fireEvent(layerEl, Object.assign(new MouseEvent('pointerup', { bubbles: true, clientX: 10, clientY: 10 }), { pointerId: 1 }));
    expect(onStroke).toHaveBeenCalledTimes(1);
  });

  it('a borracha longe de qualquer linha não apaga nada', () => {
    const onErase = vi.fn();
    render(<DrawingLayer options={{ ...DEFAULT_DRAW, eraser: true }} nodes={[stroke('a', 100, 100, [[0, 0]])]} onStroke={vi.fn()} onErase={onErase} />);
    pointer('pointerdown', 400, 400);
    pointer('pointerup', 400, 400);
    expect(onErase).not.toHaveBeenCalled();
  });
});
