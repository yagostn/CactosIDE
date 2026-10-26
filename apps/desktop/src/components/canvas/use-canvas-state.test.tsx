import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Workspace } from '@cactos-ide/shared-types';
import { useCanvasState } from './use-canvas-state';

const mocks = vi.hoisted(() => ({
  loadWorkspacePanels: vi.fn(),
  loadWorkspaceConnections: vi.fn(),
  saveWorkspacePanels: vi.fn(),
  saveWorkspaceConnection: vi.fn(),
  deleteWorkspacePanel: vi.fn(),
  deleteWorkspaceConnection: vi.fn(),
  saveWorkspaceLayout: vi.fn(),
}));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), ...mocks, runtimeErrorMessage: (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback) }));

const workspace = { id: 'w1', projectId: 'p', name: 'Canvas 1', layout: '{"version":2,"viewport":{"x":10,"y":20,"zoom":0.5},"snap":null}', createdAt: '', updatedAt: '' } as Workspace;
const panel = (id: string, x: number, y: number, kind = 'note', data: Record<string, unknown> = {}) => ({ id, workspaceId: 'w1', kind, title: id, x, y, width: 460, height: 360, data });

async function setup() {
  const view = renderHook(() => useCanvasState(workspace));
  await waitFor(() => expect(view.result.current.loaded).toBe(true));
  return view;
}
const lastSaved = () => mocks.saveWorkspacePanels.mock.calls.at(-1)?.[0] as Array<{ id: string; x: number; y: number; width: number; height: number; workspaceId: string; data: Record<string, unknown> }>;

describe('useCanvasState', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.loadWorkspacePanels.mockResolvedValue([panel('a', 0, 0), panel('b', 600, 0)]);
    mocks.loadWorkspaceConnections.mockResolvedValue([{ id: 'c1', workspaceId: 'w1', sourcePanelId: 'a', targetPanelId: 'b', label: 'liga' }, { id: 'orfa', workspaceId: 'w1', sourcePanelId: 'a', targetPanelId: 'sumiu' }]);
    for (const name of ['saveWorkspacePanels', 'saveWorkspaceConnection', 'deleteWorkspacePanel', 'deleteWorkspaceConnection', 'saveWorkspaceLayout']) mocks[name as keyof typeof mocks].mockResolvedValue(undefined);
  });

  it('carrega painéis, conexões válidas (descarta órfãs) e o layout salvo', async () => {
    const { result } = await setup();
    expect(result.current.nodes.map((node) => node.id)).toEqual(['a', 'b']);
    expect(result.current.edges.map((edge) => edge.id)).toEqual(['c1']);
    expect(result.current.layout.viewport).toEqual({ x: 10, y: 20, zoom: 0.5 });
    expect(mocks.saveWorkspacePanels).not.toHaveBeenCalled();
  });

  it('não persiste nada ao abrir e adicionar um painel grava em lote com o workspace certo', async () => {
    const { result } = await setup();
    let id = '';
    act(() => { id = result.current.addPanel('terminal'); });
    await waitFor(() => expect(mocks.saveWorkspacePanels).toHaveBeenCalledTimes(1));
    expect(lastSaved()).toHaveLength(1);
    expect(lastSaved()[0]).toMatchObject({ id, workspaceId: 'w1', width: 600, height: 360 });
    expect(result.current.selectedIds).toEqual([id]);
  });

  it('redimensionar respeita o mínimo do tipo e persiste largura e altura', async () => {
    const { result } = await setup();
    act(() => result.current.updateNode('a', { width: 50, height: 60 }));
    await waitFor(() => expect(mocks.saveWorkspacePanels).toHaveBeenCalled());
    expect(lastSaved()[0]).toMatchObject({ id: 'a', width: 280, height: 200 });
    act(() => result.current.updateNode('a', { width: 900, height: 700 }));
    await waitFor(() => expect(lastSaved()[0]).toMatchObject({ width: 900, height: 700 }));
  });

  it('mover e confirmar com commit grava só o painel alterado', async () => {
    const { result } = await setup();
    act(() => result.current.onNodesChange([{ id: 'b', type: 'position', position: { x: 777, y: 5 } }]));
    act(() => result.current.commit());
    await waitFor(() => expect(mocks.saveWorkspacePanels).toHaveBeenCalledTimes(1));
    expect(lastSaved().map((item) => [item.id, item.x, item.y])).toEqual([['b', 777, 5]]);
  });

  it('excluir remove painel e conexões dele, e desfazer/refazer restauram e removem de novo', async () => {
    const { result } = await setup();
    act(() => result.current.removeNodes(['b']));
    await waitFor(() => expect(mocks.deleteWorkspacePanel).toHaveBeenCalledWith('b'));
    expect(mocks.deleteWorkspaceConnection).toHaveBeenCalledWith('c1');
    expect(result.current.nodes.map((node) => node.id)).toEqual(['a']);
    expect(result.current.canUndo).toBe(true);

    act(() => result.current.undo());
    await waitFor(() => expect(result.current.nodes.map((node) => node.id).sort()).toEqual(['a', 'b']));
    await waitFor(() => expect(lastSaved().some((item) => item.id === 'b')).toBe(true));
    expect(mocks.saveWorkspaceConnection).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1', sourcePanelId: 'a', targetPanelId: 'b', label: 'liga' }));
    expect(result.current.edges).toHaveLength(1);
    expect(result.current.canRedo).toBe(true);

    mocks.deleteWorkspacePanel.mockClear();
    act(() => result.current.redo());
    await waitFor(() => expect(mocks.deleteWorkspacePanel).toHaveBeenCalledWith('b'));
    expect(result.current.nodes.map((node) => node.id)).toEqual(['a']);
  });

  it('organizar grava as novas posições numa única transação e pode ser desfeito', async () => {
    const { result } = await setup();
    act(() => result.current.organize());
    await waitFor(() => expect(mocks.saveWorkspacePanels).toHaveBeenCalledTimes(1));
    const [a, b] = result.current.nodes;
    const overlap = a.position.x < b.position.x + 460 && a.position.x + 460 > b.position.x && a.position.y < b.position.y + 360 && a.position.y + 360 > b.position.y;
    expect(overlap).toBe(false);
    act(() => result.current.undo());
    await waitFor(() => expect(result.current.nodes.find((node) => node.id === 'b')?.position).toEqual({ x: 600, y: 0 }));
  });

  it('conectar cria aresta visual persistida; auto-conexão e duplicada são ignoradas', async () => {
    const { result } = await setup();
    let id: string | null = null;
    act(() => { id = result.current.connect({ source: 'b', target: 'a', sourceHandle: null, targetHandle: null }); });
    expect(id).toMatch(/^edge-/);
    await waitFor(() => expect(mocks.saveWorkspaceConnection).toHaveBeenCalledWith(expect.objectContaining({ sourcePanelId: 'b', targetPanelId: 'a' })));
    act(() => { expect(result.current.connect({ source: 'b', target: 'a', sourceHandle: null, targetHandle: null })).toBeNull(); });
    act(() => { expect(result.current.connect({ source: 'a', target: 'a', sourceHandle: null, targetHandle: null })).toBeNull(); });
    act(() => result.current.updateEdge('c1', { label: 'novo' }));
    await waitFor(() => expect(mocks.saveWorkspaceConnection).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1', label: 'novo' })));
  });

  it('duplicar não copia sessões nem comentários e gera novos ids', async () => {
    mocks.loadWorkspacePanels.mockResolvedValue([panel('t', 0, 0, 'terminal', { terminalSessionId: 'sess', comments: [{ id: 'x' }], cwd: '/p' })]);
    const { result } = await setup();
    let ids: string[] = [];
    act(() => { ids = result.current.duplicateNodes(['t']); });
    expect(ids).toHaveLength(1);
    expect(ids[0]).not.toBe('t');
    const copy = result.current.nodes.find((node) => node.id === ids[0])!;
    expect(copy.data).not.toHaveProperty('terminalSessionId');
    expect(copy.data).not.toHaveProperty('comments');
    expect(copy.data.cwd).toBe('/p');
  });

  it('frente/trás mudam o zIndex e persistem em data.z', async () => {
    const { result } = await setup();
    act(() => result.current.reorder(['a'], 'front'));
    await waitFor(() => expect(lastSaved()[0].data.z).toBeGreaterThan(0));
    act(() => result.current.reorder(['b'], 'back'));
    await waitFor(() => expect(lastSaved()[0].data.z).toBeLessThan(0));
  });

  it('falha ao salvar mantém o painel na tela, avisa e reenvia no retry', async () => {
    const { result } = await setup();
    mocks.saveWorkspacePanels.mockRejectedValueOnce(new Error('disco cheio'));
    act(() => { result.current.addPanel('note'); });
    await waitFor(() => expect(result.current.saveError).toBe('disco cheio'));
    expect(result.current.nodes).toHaveLength(3);
    act(() => result.current.retrySave());
    await waitFor(() => expect(mocks.saveWorkspacePanels).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.saveError).toBeNull());
  });

  it('erro de carregamento é exposto sem painéis falsos', async () => {
    mocks.loadWorkspacePanels.mockRejectedValue(new Error('banco indisponível'));
    const view = renderHook(() => useCanvasState(workspace));
    await waitFor(() => expect(view.result.current.loadError).toBe('banco indisponível'));
    expect(view.result.current.nodes).toEqual([]);
    expect(view.result.current.loaded).toBe(false);
  });

  it('o viewport salvo é gravado com atraso e versionado', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result } = await setup();
    act(() => result.current.saveLayout({ viewport: { x: 5, y: 6, zoom: 1.25 } }));
    await vi.advanceTimersByTimeAsync(700);
    expect(mocks.saveWorkspaceLayout).toHaveBeenCalledWith('w1', expect.stringContaining('"version":2'));
    expect(mocks.saveWorkspaceLayout.mock.calls[0][1]).toContain('"zoom":1.25');
    vi.useRealTimers();
  });
});
