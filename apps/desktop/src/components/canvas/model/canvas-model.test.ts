import { describe, expect, it } from 'vitest';
import { PANEL_META, alignPanels, boundsOf, canRedo, canUndo, clampSize, createHistory, distributePanels, findFreeSpot, isPanelKind, organizePanels, parseLayout, pushHistory, redoHistory, serializeLayout, undoHistory, type PanelRect } from './canvas-model';

const rect = (id: string, x: number, y: number, width = 300, height = 200): PanelRect => ({ id, x, y, width, height });
const overlap = (a: PanelRect, b: PanelRect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

describe('limites por tipo', () => {
  it('respeita mínimos por tipo, teto e valores inválidos', () => {
    expect(clampSize('terminal', 10, 10)).toEqual({ width: PANEL_META.terminal.minWidth, height: PANEL_META.terminal.minHeight });
    expect(clampSize('browser', 99999, 700)).toEqual({ width: 4000, height: 700 });
    expect(clampSize('text', Number.NaN, 40)).toEqual({ width: 80, height: 40 });
    expect(isPanelKind('agent') && isPanelKind('drawing') && !isPanelKind('chat')).toBe(true);
  });
  it('o menu chama o editor de Bloco de notas e o browser de Navegador', () => {
    expect(PANEL_META.note.label).toBe('Bloco de notas');
    expect(PANEL_META.browser.label).toBe('Navegador');
  });
});

describe('layout versionado', () => {
  it('migra o layout v1 ("{}") e descarta lixo e viewport inválido', () => {
    expect(parseLayout('{}')).toEqual({ version: 2, viewport: null, snap: null });
    expect(parseLayout('{quebrado')).toEqual({ version: 2, viewport: null, snap: null });
    expect(parseLayout(JSON.stringify({ viewport: { x: 1, y: 2, zoom: 0 } })).viewport).toBeNull();
    expect(parseLayout(null).viewport).toBeNull();
  });
  it('ida e volta preserva viewport e snap', () => {
    const raw = serializeLayout({ viewport: { x: -40, y: 12.5, zoom: 0.75 }, snap: true });
    expect(parseLayout(raw)).toEqual({ version: 2, viewport: { x: -40, y: 12.5, zoom: 0.75 }, snap: true });
  });
});

describe('organizar', () => {
  it('é determinístico, não sobrepõe e preserva tamanhos', () => {
    const panels = [rect('c', 900, 10), rect('a', 0, 0, 500, 300), rect('b', 20, 500, 200, 100), rect('d', 50, 50, 320, 220), rect('e', 700, 700)];
    const first = organizePanels(panels);
    const second = organizePanels([...panels].reverse());
    expect([...first]).toEqual([...second]);
    const placed = panels.map((panel) => ({ ...panel, ...first.get(panel.id)! }));
    for (let i = 0; i < placed.length; i += 1) for (let j = i + 1; j < placed.length; j += 1) expect(overlap(placed[i], placed[j])).toBe(false);
  });
  it('quebra linha na largura alvo', () => {
    const result = organizePanels([rect('a', 0, 0), rect('b', 1, 0), rect('c', 2, 0)], 700);
    expect(result.get('a')!.y).toBe(0);
    expect(result.get('c')!.y).toBeGreaterThan(0);
  });
});

describe('alinhar e distribuir', () => {
  it('alinha à esquerda, à direita e embaixo', () => {
    const items = [rect('a', 10, 0, 100, 50), rect('b', 200, 100, 300, 80)];
    expect(alignPanels(items, 'left').get('b')).toEqual({ x: 10, y: 100 });
    expect(alignPanels(items, 'right').get('a')).toEqual({ x: 400, y: 0 });
    expect(alignPanels(items, 'bottom').get('a')).toEqual({ x: 10, y: 130 });
    expect(alignPanels([items[0]], 'left').size).toBe(0);
  });
  it('distribui espaços iguais e exige 3+ painéis', () => {
    const items = [rect('a', 0, 0, 100, 50), rect('b', 130, 0, 100, 50), rect('c', 400, 0, 100, 50)];
    const out = distributePanels(items, 'horizontal');
    expect(out.get('a')!.x).toBe(0);
    expect(out.get('c')!.x).toBe(400);
    expect(out.get('b')!.x).toBe(200);
    expect(distributePanels(items.slice(0, 2), 'horizontal').size).toBe(0);
  });
});

describe('enquadrar e posicionar', () => {
  it('bounds dos painéis reais, nulo sem painéis', () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([rect('a', 10, 20, 100, 50), rect('b', -30, 5, 40, 40)])).toEqual({ x: -30, y: 5, width: 140, height: 65 });
  });
  it('acha uma vaga livre sem sobrepor', () => {
    const spot = findFreeSpot([rect('a', 0, 0, 600, 400)], { width: 300, height: 200 }, { x: 0, y: 0 });
    expect(overlap({ id: 'n', ...spot, width: 300, height: 200 }, rect('a', 0, 0, 600, 400))).toBe(false);
  });
});

describe('histórico', () => {
  it('desfaz, refaz, ignora no-op e zera o futuro ao novo passo', () => {
    let history = createHistory({ n: 0 });
    history = pushHistory(history, { n: 1 });
    expect(pushHistory(history, { n: 1 })).toBe(history);
    history = pushHistory(history, { n: 2 });
    expect(canUndo(history)).toBe(true);
    history = undoHistory(history);
    expect(history.present).toEqual({ n: 1 });
    expect(canRedo(history)).toBe(true);
    history = redoHistory(history);
    expect(history.present).toEqual({ n: 2 });
    history = undoHistory(undoHistory(history));
    history = pushHistory(history, { n: 9 });
    expect(canRedo(history)).toBe(false);
    expect(undoHistory(createHistory(1)).present).toBe(1);
  });
});
