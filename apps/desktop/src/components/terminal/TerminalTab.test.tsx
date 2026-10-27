import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { TerminalTab } from './TerminalTab';

const mocks = vi.hoisted(() => ({ views: [] as Array<Record<string, unknown>>, os: { value: 'macos' } }));
vi.mock('./TerminalView', () => ({ TerminalView: (props: Record<string, unknown>) => { mocks.views.push(props); return <div data-testid="terminal-view" />; } }));
vi.mock('../../lib/platform', () => ({ get desktopOs() { return mocks.os.value; }, isMac: true }));

const project: Project = { id: 'p', name: 'Alpha', path: '/work/alpha', createdAt: '', updatedAt: '' };
const base: WorkspaceTab = { id: 't', kind: 'terminal', projectId: 'p', workspaceId: null, title: 'Claude Code', sessionId: null };
const lastProps = () => mocks.views[mocks.views.length - 1];

describe('TerminalTab com agente CLI', () => {
  beforeEach(() => { mocks.views.length = 0; mocks.os.value = 'macos'; });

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
});
