import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { TerminalTab } from './TerminalTab';

const mocks = vi.hoisted(() => ({ views: [] as Array<Record<string, unknown>>, os: { value: 'macos' }, tauri: { value: false }, mcp: vi.fn(), release: vi.fn(), ckpt: vi.fn(), setAgent: vi.fn(), notifyAttention: vi.fn() }));
vi.mock('../../lib/checkpoints', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/checkpoints')>()), autoCheckpoint: mocks.ckpt }));
vi.mock('../../lib/runtime', async (importOriginal) => Object.defineProperty({ ...(await importOriginal<typeof import('../../lib/runtime')>()), setTerminalAgent: mocks.setAgent, notifyTerminalAttention: mocks.notifyAttention }, 'isTauriRuntime', { get: () => mocks.tauri.value, enumerable: true }));
vi.mock('../../lib/agent-mcp', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/agent-mcp')>()), mcpLaunchArgs: mocks.mcp, releaseMcpLease: mocks.release }));
vi.mock('./TerminalView', () => ({ TerminalView: (props: Record<string, unknown>) => { mocks.views.push(props); return <div data-testid="terminal-view" />; } }));
vi.mock('../../lib/platform', () => ({ get desktopOs() { return mocks.os.value; }, isMac: true }));

const project: Project = { id: 'p', name: 'Alpha', path: '/work/alpha', createdAt: '', updatedAt: '' };
const base: WorkspaceTab = { id: 't', kind: 'terminal', projectId: 'p', workspaceId: null, title: 'Claude Code', sessionId: null };
const lastProps = () => mocks.views[mocks.views.length - 1];

describe('TerminalTab com agente CLI', () => {
  beforeEach(() => { mocks.views.length = 0; mocks.os.value = 'macos'; mocks.tauri.value = false; mocks.mcp.mockReset(); mocks.release.mockReset(); mocks.setAgent.mockReset().mockResolvedValue(undefined); mocks.notifyAttention.mockReset().mockResolvedValue(undefined); mocks.ckpt.mockReset().mockResolvedValue({ created: false, checkpoint: null, warning: null }); });

  it('vincula o PTY do agente e emite só uma aprovação por prompt detectado', () => {
    render(<TerminalTab tab={{ ...base, agentId: 'claude', sessionId: 'pty-1' }} project={project} onPatch={vi.fn()} />);
    expect(mocks.setAgent).toHaveBeenCalledWith('pty-1', 'claude');
    act(() => (lastProps().onAttentionChange as (attention: boolean) => void)(true));
    act(() => (lastProps().onAttentionChange as (attention: boolean) => void)(true));
    expect(mocks.notifyAttention).toHaveBeenCalledTimes(1);
    expect(mocks.notifyAttention).toHaveBeenCalledWith('pty-1', 'claude', expect.any(String));
    act(() => (lastProps().onAttentionChange as (attention: boolean) => void)(false));
    act(() => (lastProps().onAttentionChange as (attention: boolean) => void)(true));
    expect(mocks.notifyAttention).toHaveBeenCalledTimes(2);
  });

  it('aba nova de agente passa a linha de lançamento com o caminho entre aspas; terminal normal não passa nada', () => {
    render(<TerminalTab tab={{ ...base, agentId: 'claude', agentExecutable: '/Users/a b/bin/claude', launch: true }} project={project} onPatch={vi.fn()} />);
    expect(lastProps().initialInput).toBe("'/Users/a b/bin/claude'\r");
    mocks.views.length = 0;
    render(<TerminalTab tab={{ ...base, title: 'zsh' }} project={project} onPatch={vi.fn()} />);
    expect(lastProps().initialInput).toBeNull();
  });

  it('aba restaurada (sem launch) NUNCA reinicia o agente sozinha', () => {
    render(<TerminalTab tab={{ ...base, agentId: 'claude', agentExecutable: '/bin/claude', sessionId: 's-antiga' }} project={project} onPatch={vi.fn()} />);
    expect(lastProps().initialInput).toBeNull();
    expect(lastProps().preferredSessionId).toBe('s-antiga');
  });

  it('cada aba usa o diretório do projeto/worktree e um PTY novo (sem reaproveitar sessão em execução)', () => {
    render(<TerminalTab tab={{ ...base, agentId: 'codex', agentExecutable: '/bin/codex', launch: true, cwd: '/work/alpha-wt' }} project={project} onPatch={vi.fn()} />);
    expect((lastProps().project as Project).path).toBe('/work/alpha-wt');
    expect(lastProps().reuseRunning).toBe(false);
  });

  it('no Windows o agente é iniciado pelo operador & do PowerShell', () => {
    mocks.os.value = 'windows';
    render(<TerminalTab tab={{ ...base, agentId: 'claude', agentExecutable: 'C:\\Users\\a\\claude.exe', launch: true }} project={project} onPatch={vi.fn()} />);
    expect(lastProps().initialInput).toBe("& 'C:\\Users\\a\\claude.exe'\r");
  });

  it('caminho com caractere de controle é recusado (nada é digitado no shell)', () => {
    render(<TerminalTab tab={{ ...base, agentId: 'claude', agentExecutable: '/bin/claude\nrm -rf /', launch: true }} project={project} onPatch={vi.fn()} />);
    expect(lastProps().initialInput).toBeNull();
  });

  it('ao enviar a linha desliga o launch e a aba de agente mantém o título do agente', () => {
    const onPatch = vi.fn();
    render(<TerminalTab tab={{ ...base, agentId: 'claude', agentExecutable: '/bin/claude', launch: true }} project={project} onPatch={onPatch} />);
    act(() => (lastProps().onInitialInputSent as () => void)());
    expect(onPatch).toHaveBeenCalledWith('t', { launch: false });
    act(() => (lastProps().onShell as (shell: string) => void)('/bin/zsh'));
    expect(onPatch).not.toHaveBeenCalledWith('t', expect.objectContaining({ title: expect.anything() }));
    expect(screen.getByTestId('terminal-view')).toBeInTheDocument();
  });

  it('terminal comum continua titulando por shell + pasta', () => {
    const onPatch = vi.fn();
    render(<TerminalTab tab={{ ...base, title: 'x' }} project={project} onPatch={onPatch} />);
    act(() => (lastProps().onShell as (shell: string) => void)('/bin/zsh'));
    expect(onPatch).toHaveBeenCalledWith('t', { title: 'zsh · alpha' });
  });

  describe('MCPs do Hub no lançamento (desktop)', () => {
    const agentTab: WorkspaceTab = { ...base, agentId: 'claude', agentExecutable: '/bin/claude', launch: true };

    it('espera o backend preparar, anexa os argumentos de sessão ao fim da linha e mostra o aviso dispensável', async () => {
      mocks.tauri.value = true;
      mocks.mcp.mockResolvedValue({ lease: 'lease-0123456789ab', args: ['--mcp-config', '/data/mcp-sessions/claude-1.json'], plan: { agentId: 'claude', supported: true, how: 'x', injected: ['github'], skipped: [{ name: 'banco', reason: 'desativado' }], outOfScope: [] } });
      render(<TerminalTab tab={agentTab} project={project} onPatch={vi.fn()} />);
      expect(screen.getByRole('status')).toHaveTextContent('Preparando o agente');
      expect(mocks.views).toHaveLength(0);
      await waitFor(() => expect(screen.getByTestId('terminal-view')).toBeInTheDocument());
      expect(mocks.mcp).toHaveBeenCalledWith('claude', '/work/alpha');
      expect(lastProps().initialInput).toBe("'/bin/claude' '--mcp-config' '/data/mcp-sessions/claude-1.json'\r");
      const banner = render(lastProps().banner as React.ReactElement);
      expect(banner.getByRole('status')).toHaveTextContent('MCPs disponibilizados: github. Não disponibilizado “banco”: desativado.');
      expect(String(lastProps().initialInput)).not.toMatch(/token|secret|segredo/i);
    });

    it('se o Hub falhar (sem argumentos) o agente abre normalmente, sem aviso', async () => {
      mocks.tauri.value = true;
      mocks.mcp.mockResolvedValue({ args: [], plan: null });
      render(<TerminalTab tab={agentTab} project={project} onPatch={vi.fn()} />);
      await waitFor(() => expect(screen.getByTestId('terminal-view')).toBeInTheDocument());
      expect(lastProps().initialInput).toBe("'/bin/claude'\r");
      expect(lastProps().banner).toBeNull();
    });

    it('não consulta o Hub para aba restaurada, terminal comum ou host SSH', () => {
      mocks.tauri.value = true;
      render(<TerminalTab tab={{ ...agentTab, launch: false, sessionId: 's' }} project={project} onPatch={vi.fn()} />);
      render(<TerminalTab tab={{ ...base, title: 'zsh' }} project={project} onPatch={vi.fn()} />);
      render(<TerminalTab tab={{ ...agentTab, sshConnectionId: 'ssh-1' }} project={project} onPatch={vi.fn()} />);
      expect(mocks.mcp).not.toHaveBeenCalled();
      expect(screen.getAllByTestId('terminal-view')).toHaveLength(3);
    });

    it('o aviso pode ser dispensado', async () => {
      mocks.tauri.value = true;
      mocks.mcp.mockResolvedValue({ args: [], plan: { agentId: 'claude', supported: true, how: 'x', injected: ['fs'], skipped: [], outOfScope: [] } });
      const view = render(<TerminalTab tab={agentTab} project={project} onPatch={vi.fn()} />);
      await waitFor(() => expect(lastProps().banner).not.toBeNull());
      const banner = render(lastProps().banner as React.ReactElement);
      fireEvent.click(banner.getByRole('button', { name: 'Dispensar aviso' }));
      view.rerender(<TerminalTab tab={agentTab} project={project} onPatch={vi.fn()} />);
      await waitFor(() => expect(lastProps().banner).toBeNull());
    });

    it('os arquivos temporários são apagados quando o PTY termina e quando a aba fecha (uma vez só)', async () => {
      mocks.tauri.value = true;
      mocks.mcp.mockResolvedValue({ lease: 'lease-0123456789ab', args: ['--mcp-config', '/data/mcp-sessions/claude-1.json'], plan: null });
      const view = render(<TerminalTab tab={agentTab} project={project} onPatch={vi.fn()} />);
      await waitFor(() => expect(screen.getByTestId('terminal-view')).toBeInTheDocument());
      expect(mocks.release).not.toHaveBeenCalled();
      act(() => (lastProps().onSessionId as (id: string | null) => void)('sess-1')); // sessão ativa: mantém o arquivo
      expect(mocks.release).not.toHaveBeenCalled();
      act(() => (lastProps().onSessionId as (id: string | null) => void)(null)); // PTY terminou
      expect(mocks.release).toHaveBeenCalledTimes(1);
      expect(mocks.release).toHaveBeenCalledWith('lease-0123456789ab');
      view.unmount(); // fechar a aba depois não libera de novo
      expect(mocks.release).toHaveBeenCalledTimes(2);
      expect(mocks.release.mock.calls[1][0]).toBeNull();
    });

    it('fechar a aba com a sessão ainda ativa também apaga os arquivos', async () => {
      mocks.tauri.value = true;
      mocks.mcp.mockResolvedValue({ lease: 'lease-aaaaaaaaaaaa', args: ['--mcp-config', '/x.json'], plan: null });
      const view = render(<TerminalTab tab={agentTab} project={project} onPatch={vi.fn()} />);
      await waitFor(() => expect(screen.getByTestId('terminal-view')).toBeInTheDocument());
      view.unmount();
      expect(mocks.release).toHaveBeenCalledWith('lease-aaaaaaaaaaaa');
    });

    it('cria o checkpoint ANTES de lançar o agente e avisa no banner (junto dos MCPs)', async () => {
      mocks.tauri.value = true;
      const order: string[] = [];
      mocks.ckpt.mockImplementation(async () => { order.push('checkpoint'); return { created: true, checkpoint: { label: 'Antes de Claude Code' }, warning: null }; });
      mocks.mcp.mockImplementation(async () => { order.push('mcp'); return { lease: null, args: [], plan: { agentId: 'claude', supported: true, how: 'x', injected: ['github'], skipped: [], outOfScope: [] } }; });
      render(<TerminalTab tab={agentTab} project={project} onPatch={vi.fn()} />);
      await waitFor(() => expect(screen.getByTestId('terminal-view')).toBeInTheDocument());
      expect(order).toEqual(['checkpoint', 'mcp']);
      expect(mocks.ckpt).toHaveBeenCalledWith('/work/alpha', 'Claude Code', 'claude');
      const banner = render(lastProps().banner as React.ReactElement);
      expect(banner.getByRole('status')).toHaveTextContent(/Checkpoint criado antes da sessão: “Antes de Claude Code”.*MCPs disponibilizados: github/);
    });

    it('falha no checkpoint vira aviso e o agente abre mesmo assim', async () => {
      mocks.tauri.value = true;
      mocks.ckpt.mockResolvedValue({ created: false, checkpoint: null, warning: 'Não foi possível criar o checkpoint automático: tempo esgotado' });
      mocks.mcp.mockResolvedValue({ args: [], plan: null, lease: null });
      render(<TerminalTab tab={agentTab} project={project} onPatch={vi.fn()} />);
      await waitFor(() => expect(screen.getByTestId('terminal-view')).toBeInTheDocument());
      expect(lastProps().initialInput).toBe("'/bin/claude'\r");
      expect(render(lastProps().banner as React.ReactElement).getByRole('status')).toHaveTextContent(/tempo esgotado/);
    });
  });
});
