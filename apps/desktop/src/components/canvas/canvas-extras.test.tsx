import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NodeProps } from '@xyflow/react';
import type { Project, Workspace } from '@cactos-ide/shared-types';
import { DialogHost } from '../shared/dialogs';
import { TooltipProvider } from '../shared/Tooltip';
import { CanvasActionsContext, type CanvasActions } from './CanvasContext';
import { CanvasList } from './CanvasSidebarItems';
import { useNodeRuntime } from './canvas-runtime-store';
import { ExternalTaskNode } from './nodes/ExternalTaskNode';
import { TerminalNode } from './nodes/PtyNode';

const mocks = vi.hoisted(() => ({ handle: { current: null as null | { readOutput: () => string } } }));

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  Handle: () => null,
  NodeResizer: () => null,
  NodeToolbar: () => null,
}));
vi.mock('../terminal/TerminalView', () => ({
  TerminalView: (props: { onTerminal?: (handle: { readOutput: () => string } | null) => void }) => {
    props.onTerminal?.({ readOutput: () => mocks.handle.current?.readOutput() ?? '' });
    return <div data-testid="terminal-view" />;
  },
}));
vi.mock('./canvas-backend', () => ({ openInIterm: vi.fn() }));

const ws = (id: string, name: string, createdAt: string, updatedAt = createdAt): Workspace => ({ id, projectId: 'p', name, layout: '{}', createdAt, updatedAt });
const project: Project = { id: 'p', name: 'P', path: '/work/p', createdAt: '', updatedAt: '' };

describe('sidebar: ordenar e buscar canvas', () => {
  beforeEach(() => localStorage.clear());
  const list = [ws('1', 'Planejamento', '2026-01-02', '2026-03-01'), ws('2', 'Canvas 10', '2026-01-03', '2026-01-05'), ws('3', 'Canvas 2', '2026-01-01', '2026-02-01'), ws('4', 'Revisão', '2026-01-04', '2026-01-04')];
  const setup = () => render(<TooltipProvider><CanvasList workspaces={list} activeId="3" onCreate={vi.fn()} onOpen={vi.fn()} onRename={vi.fn(async () => undefined)} onDuplicate={vi.fn()} onDelete={vi.fn()} /></TooltipProvider>);
  const names = () => screen.getAllByRole('button').filter((button) => /^Abrir /.test(button.getAttribute('aria-label') ?? '')).map((button) => button.getAttribute('aria-label')!.replace('Abrir ', ''));

  it('mostra a busca só com vários canvas e filtra ignorando acento', () => {
    setup();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar canvas' }), { target: { value: 'revisao' } });
    expect(names()).toEqual(['Revisão']);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar canvas' }), { target: { value: 'zzz' } });
    expect(screen.getByText('Nenhum canvas encontrado.')).toBeInTheDocument();
  });

  it('não mostra a busca com poucos canvas', () => {
    render(<TooltipProvider><CanvasList workspaces={list.slice(0, 2)} activeId={null} onCreate={vi.fn()} onOpen={vi.fn()} onRename={vi.fn(async () => undefined)} onDuplicate={vi.fn()} onDelete={vi.fn()} /></TooltipProvider>);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('ordena por criação (padrão), nome e recentes, e lembra a escolha', async () => {
    const view = setup();
    expect(names()).toEqual(['Canvas 2', 'Planejamento', 'Canvas 10', 'Revisão']);
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar canvas' }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Nome (A→Z)' }));
    expect(names()).toEqual(['Canvas 2', 'Canvas 10', 'Planejamento', 'Revisão']);
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar canvas' }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Alterados recentemente' }));
    expect(names()).toEqual(['Planejamento', 'Canvas 2', 'Canvas 10', 'Revisão']);
    expect(JSON.parse(localStorage.getItem('cactos-ide.canvas-order.v1')!)).toBe('recent');
    view.unmount();
    setup();
    expect(names()[0]).toBe('Planejamento');
  });
});

describe('terminal do Canvas: copiar saída', () => {
  beforeEach(() => {
    useNodeRuntime.setState({ byNode: {} });
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
  });
  const props = { id: 't1', data: { kind: 'terminal', title: 'Build' }, selected: false, type: 'canvas', width: 500, height: 300 } as unknown as NodeProps;
  const actionsValue = (): CanvasActions => ({ project, workspace: ws('w', 'C', ''), hostLabel: 'Este computador', isRemote: false, selectedCount: 0, connectingFrom: null, updateNode: vi.fn(), removeNode: vi.fn(), duplicateNode: vi.fn(), beginConnect: vi.fn(), openTool: vi.fn(), commit: vi.fn(), openFile: vi.fn(), openDiff: vi.fn(), chooseAgentFor: vi.fn(), reorderNode: vi.fn(), agentNodes: [], linkNodes: vi.fn(() => true), typeIntoNode: vi.fn(async () => true), notify: vi.fn() });

  it('copia o texto do buffer e avisa; sem saída avisa sem copiar', async () => {
    useNodeRuntime.getState().patch('t1', { phase: 'running', sessionId: 's', run: 1 });
    render(<TooltipProvider><CanvasActionsContext.Provider value={actionsValue()}><TerminalNode {...props} /></CanvasActionsContext.Provider></TooltipProvider>);
    mocks.handle.current = { readOutput: () => '' };
    fireEvent.click(screen.getByRole('button', { name: 'Opções de Build' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copiar saída' }));
    expect(await screen.findByText('sem saída para copiar')).toBeInTheDocument();
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();

    mocks.handle.current = { readOutput: () => '$ pnpm test\n✓ 12 testes' };
    fireEvent.click(screen.getByRole('button', { name: 'Opções de Build' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copiar saída' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('$ pnpm test\n✓ 12 testes'));
    expect(await screen.findByText('saída copiada (2 linhas)')).toBeInTheDocument();
  });

  it('com a sessão parada a opção fica desabilitada', async () => {
    render(<TooltipProvider><CanvasActionsContext.Provider value={actionsValue()}><TerminalNode {...props} /></CanvasActionsContext.Provider></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Opções de Build' }));
    expect(await screen.findByRole('menuitem', { name: 'Copiar saída' })).toBeDisabled();
  });
});

describe('tarefa vinculada a agente', () => {
  const task = { id: 'x1', data: { kind: 'external-task', title: 'Corrigir login', provider: 'github', externalId: '42', description: 'Erro 500', externalUrl: 'https://github.com/x/y/issues/42' }, selected: false, type: 'canvas', width: 300, height: 180 } as unknown as NodeProps;
  function setup(overrides: Partial<CanvasActions> = {}) {
    const value: CanvasActions = { project, workspace: ws('w', 'C', ''), hostLabel: 'Este computador', isRemote: false, selectedCount: 0, connectingFrom: null, updateNode: vi.fn(), removeNode: vi.fn(), duplicateNode: vi.fn(), beginConnect: vi.fn(), openTool: vi.fn(), commit: vi.fn(), openFile: vi.fn(), openDiff: vi.fn(), chooseAgentFor: vi.fn(), reorderNode: vi.fn(), agentNodes: [], linkNodes: vi.fn(() => true), typeIntoNode: vi.fn(async () => true), notify: vi.fn(), ...overrides };
    render(<TooltipProvider><DialogHost /><CanvasActionsContext.Provider value={value}><ExternalTaskNode {...task} /></CanvasActionsContext.Provider></TooltipProvider>);
    return value;
  }
  const open = async (item: RegExp) => {
    fireEvent.click(screen.getByRole('button', { name: 'Opções de Corrigir login' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: item }));
  };

  it('vincular cria só uma conexão visual "tarefa" com o agente escolhido', async () => {
    const value = setup({ agentNodes: [{ id: 'a1', title: 'Claude Code', sessionId: null }, { id: 'a2', title: 'Codex', sessionId: 's' }] });
    await open(/Vincular a um agente/);
    const dialog = await screen.findByRole('dialog', { name: 'Vincular a qual agente?' });
    fireEvent.click(within(dialog).getByRole('listitem', { name: /Codex/ }));
    await waitFor(() => expect(value.linkNodes).toHaveBeenCalledWith('x1', 'a2', 'tarefa'));
    expect(value.typeIntoNode).not.toHaveBeenCalled();
  });

  it('sem agentes no canvas avisa em vez de falhar', async () => {
    const value = setup();
    await open(/Vincular a um agente/);
    await waitFor(() => expect(value.notify).toHaveBeenCalledWith(expect.stringContaining('Adicione um agente')));
  });

  it('enviar mostra a prévia exata, só lista agentes com sessão ativa e digita sem Enter ao confirmar', async () => {
    const value = setup({ agentNodes: [{ id: 'a1', title: 'Claude Code', sessionId: null }, { id: 'a2', title: 'Codex', sessionId: 's' }] });
    await open(/Enviar a um agente/);
    const choice = await screen.findByRole('dialog', { name: 'Enviar a tarefa a qual agente?' });
    expect(within(choice).queryByRole('listitem', { name: /Claude Code/ })).not.toBeInTheDocument();
    fireEvent.click(within(choice).getByRole('listitem', { name: /Codex/ }));
    const preview = await screen.findByRole('dialog', { name: 'Enviar a tarefa para Codex?' });
    expect(preview).toHaveTextContent('Tarefa (github #42): Corrigir login — Erro 500 — https://github.com/x/y/issues/42');
    expect(value.typeIntoNode).not.toHaveBeenCalled();
    fireEvent.click(within(preview).getByRole('button', { name: 'Digitar no agente' }));
    await waitFor(() => expect(value.typeIntoNode).toHaveBeenCalledWith('a2', 'Tarefa (github #42): Corrigir login — Erro 500 — https://github.com/x/y/issues/42'));
    const sent = vi.mocked(value.typeIntoNode).mock.calls[0][1];
    expect(sent).not.toMatch(/[\r\n]/);
  });

  it('cancelar a prévia não escreve nada no terminal', async () => {
    const value = setup({ agentNodes: [{ id: 'a2', title: 'Codex', sessionId: 's' }] });
    await open(/Enviar a um agente/);
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Enviar a tarefa a qual agente?' })).getByRole('listitem', { name: /Codex/ }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Enviar a tarefa para Codex?' })).getByRole('button', { name: 'Cancelar' }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(value.typeIntoNode).not.toHaveBeenCalled();
  });

  it('sem agente com sessão ativa não oferece o envio', async () => {
    const value = setup({ agentNodes: [{ id: 'a1', title: 'Claude Code', sessionId: null }] });
    await open(/Enviar a um agente/);
    await waitFor(() => expect(value.notify).toHaveBeenCalledWith(expect.stringContaining('Nenhum agente com sessão ativa')));
  });
});
