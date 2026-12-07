import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentLoginTerminal } from './AgentLoginTerminal';

const mocks = vi.hoisted(() => ({
  create: vi.fn(), resize: vi.fn(), buffer: vi.fn(), terminate: vi.fn(), write: vi.fn(), focus: vi.fn(),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => vi.fn()) }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    rows = 24;
    cols = 80;
    loadAddon() {}
    open() {}
    write() {}
    focus() { mocks.focus(); }
    dispose() {}
    onData() {}
  },
}));
vi.mock('../../components/terminal/terminal-renderer', () => ({ enableGpuRenderer: vi.fn() }));
vi.mock('../../lib/runtime', () => ({
  createAgentLoginTerminal: mocks.create,
  resizeTerminal: mocks.resize,
  takeTerminalBuffer: mocks.buffer,
  terminateTerminal: mocks.terminate,
  writeTerminal: mocks.write,
}));

describe('login de agentes no terminal integrado', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.create.mockResolvedValue({ id: 'login-session', shell: 'cline', status: 'running' });
    mocks.buffer.mockResolvedValue('');
    mocks.resize.mockResolvedValue(undefined);
    mocks.terminate.mockResolvedValue(undefined);
    mocks.write.mockResolvedValue(undefined);
    window.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
  });

  it.each([['cline', 'Cline CLI'], ['mistral-vibe', 'Mistral Vibe']])('%s cria o PTY oficial e foca o terminal', async (id, name) => {
    render(<AgentLoginTerminal id={id} name={name} onDone={() => {}} onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: `Conectar ${name}` })).toBeInTheDocument();
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(id, 24, 80));
    expect(mocks.focus).toHaveBeenCalledOnce();
  });

  it('mostra falha ao abrir o PTY sem enviar comandos', async () => {
    mocks.create.mockRejectedValue(new Error('Executável do agente não encontrado.'));
    render(<AgentLoginTerminal id="cline" name="Cline CLI" onDone={() => {}} onClose={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Executável do agente não encontrado.');
    expect(mocks.write).not.toHaveBeenCalled();
  });
});
