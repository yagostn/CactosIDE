import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { TooltipProvider } from '../shared/Tooltip';
import { TerminalView } from './TerminalView';

const Wrapped = (props: React.ComponentProps<typeof TerminalView>) => <TooltipProvider><TerminalView {...props} /></TooltipProvider>;

const mocks = vi.hoisted(() => ({
  listTerminals: vi.fn(), attachTerminal: vi.fn(), createTerminal: vi.fn(), terminateTerminal: vi.fn(),
  takeTerminalBuffer: vi.fn(), writeTerminal: vi.fn(), resizeTerminal: vi.fn(),
}));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('./terminal-renderer', () => ({ enableGpuRenderer: vi.fn() }));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    rows = 24; cols = 80; options: Record<string, unknown> = {}; buffer = { active: { length: 0, getLine: () => undefined } };
    loadAddon() {} open() {} write() {} focus() {} dispose() {} refresh() {} hasSelection() { return false; }
    onData() {} onResize() {} attachCustomKeyEventHandler() {} registerLinkProvider() {}
  },
}));
vi.mock('../../lib/runtime', () => ({ isTauriRuntime: true, ...mocks }));
vi.mock('../../lib/app-links', () => ({ openAppLink: vi.fn() }));

const project: Project = { id: 'p', name: 'Alpha', path: '/work/alpha', createdAt: '', updatedAt: '' };
const session = (id: string) => ({ id, shell: '/bin/zsh', status: 'running' });

describe('TerminalView: entrada inicial (agente CLI)', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.listTerminals.mockResolvedValue([]);
    mocks.createTerminal.mockResolvedValue(session('novo'));
    mocks.attachTerminal.mockResolvedValue(session('existente'));
    mocks.takeTerminalBuffer.mockResolvedValue('');
    mocks.writeTerminal.mockResolvedValue(undefined);
    mocks.resizeTerminal.mockResolvedValue(undefined);
    mocks.terminateTerminal.mockResolvedValue(undefined);
    window.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
  });

  it('PTY novo: cria no cwd do projeto e digita a linha do agente uma única vez, depois do prompt', async () => {
    const sent = vi.fn();
    render(<Wrapped variant="tab" project={project} reuseRunning={false} initialInput={"'/bin/claude'\r"} onInitialInputSent={sent} />);
    await waitFor(() => expect(mocks.createTerminal).toHaveBeenCalledWith('/work/alpha', 24, 80, null));
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(mocks.writeTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.writeTerminal).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(mocks.writeTerminal).toHaveBeenCalledWith('novo', "'/bin/claude'\r");
  });

  it('sessão reaproveitada (attach) nunca recebe a linha do agente', async () => {
    mocks.listTerminals.mockResolvedValue([{ id: 'existente', status: 'running' }]);
    render(<Wrapped variant="tab" project={project} preferredSessionId="existente" reuseRunning={false} initialInput={"'/bin/claude'\r"} />);
    await waitFor(() => expect(mocks.attachTerminal).toHaveBeenCalledWith('existente'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 700)); });
    expect(mocks.createTerminal).not.toHaveBeenCalled();
    expect(mocks.writeTerminal).not.toHaveBeenCalled();
  });

  it('terminal comum (sem initialInput) não digita nada', async () => {
    render(<Wrapped variant="tab" project={project} reuseRunning={false} />);
    await waitFor(() => expect(mocks.createTerminal).toHaveBeenCalled());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 700)); });
    expect(mocks.writeTerminal).not.toHaveBeenCalled();
  });

  it('duas abas do mesmo agente criam dois PTYs independentes', async () => {
    mocks.createTerminal.mockResolvedValueOnce(session('um')).mockResolvedValueOnce(session('dois'));
    render(<><Wrapped variant="tab" project={project} reuseRunning={false} initialInput={"'/bin/claude'\r"} /><Wrapped variant="tab" project={project} reuseRunning={false} initialInput={"'/bin/claude'\r"} /></>);
    await waitFor(() => expect(mocks.createTerminal).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mocks.writeTerminal.mock.calls.map((call) => call[0]).sort()).toEqual(['dois', 'um']), { timeout: 2000 });
  });

  it('falha ao criar o PTY mostra erro e não digita nada', async () => {
    mocks.createTerminal.mockRejectedValue(new Error('sem permissão'));
    const { container } = render(<Wrapped variant="tab" project={project} reuseRunning={false} initialInput={"'/bin/claude'\r"} />);
    await waitFor(() => expect(container.textContent).toMatch(/sem permissão|Erro/));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 700)); });
    expect(mocks.writeTerminal).not.toHaveBeenCalled();
  });
});
