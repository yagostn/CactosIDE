import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentAdapterInfo, Project } from '@cactos-ide/shared-types';
import { useRepoStatus } from '../../stores/repo-status-store';
import { TooltipProvider } from '../shared/Tooltip';
import { StatusBar } from './StatusBar';

const mocks = vi.hoisted(() => ({ detectAgents: vi.fn(), detectRemoteAgents: vi.fn(), gitStatus: vi.fn(), listSshConnections: vi.fn(), testSshConnection: vi.fn() }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, ...mocks }));
vi.mock('../../lib/workspace-tools', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/workspace-tools')>()), gitNumstat: vi.fn(async () => []) }));

const project: Project = { id: 's1', name: 'Projeto', path: '/work/p', createdAt: '', updatedAt: '' };
const adapter = (id: string, name: string, installed: boolean): AgentAdapterInfo => ({ id, provider: id, displayName: name, executable: id, installed, version: installed ? '1.0' : null, capabilities: [], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' });

function setup(props: Partial<React.ComponentProps<typeof StatusBar>> = {}) {
  const handlers = { onOpenGit: vi.fn(), onOpenUpdate: vi.fn(), onOpenHosts: vi.fn(), onOpenSshTerminal: vi.fn() };
  render(<TooltipProvider><StatusBar project={project} terminalCount={2} nodeCount={3} edgeCount={1} updateVersion={null} {...handlers} {...props} /></TooltipProvider>);
  return handlers;
}

describe('StatusBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useRepoStatus.setState({ byProject: {} });
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('codex', 'Codex', true), adapter('gemini', 'Gemini CLI', false)]);
    mocks.gitStatus.mockResolvedValue({ branch: 'main', upstream: 'origin/main', ahead: 1, behind: 0, changes: [{ path: 'a', indexStatus: ' ', worktreeStatus: 'M', conflicted: true }] });
    mocks.listSshConnections.mockResolvedValue([{ id: 'ssh-1', name: 'VPS prod', host: '203.0.113.9', port: 22, username: 'deploy', identityFile: null, forwardAgent: 0, createdAt: '', updatedAt: '' }]);
  });

  it('não mostra consumo dos agentes na barra inferior', async () => {
    setup();
    expect(await screen.findByRole('button', { name: /branch main/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Claude Code.*Cota/ })).not.toBeInTheDocument();
  });

  it('mostra host local, branch com ahead e alerta de conflito acionável', async () => {
    const handlers = setup();
    expect(screen.getByRole('button', { name: /Host: Local.*conectado/ })).toBeInTheDocument();
    const branch = await screen.findByRole('button', { name: /branch main/ });
    expect(branch).toHaveTextContent('Projeto · main');
    fireEvent.click(await screen.findByRole('button', { name: /1 conflito/ }));
    expect(handlers.onOpenGit).toHaveBeenCalled();
  });

  it('host SSH mostra apelido (sem IP ou usuário) e só testa a conexão por ação explícita', async () => {
    mocks.testSshConnection.mockResolvedValue('Conexão SSH verificada');
    const handlers = setup({ project: { ...project, path: 'ssh://ssh-1/srv/app' } });
    const host = await screen.findByRole('button', { name: /Host: SSH: VPS prod.*não verificado/ });
    expect(document.body).not.toHaveTextContent('203.0.113.9');
    expect(document.body).not.toHaveTextContent('deploy');
    expect(mocks.testSshConnection).not.toHaveBeenCalled();
    fireEvent.click(host);
    fireEvent.click(await screen.findByRole('button', { name: 'Testar conexão' }));
    await waitFor(() => expect(mocks.testSshConnection).toHaveBeenCalledWith('ssh-1'));
    expect(await screen.findByText('Conexão SSH verificada')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gerenciar hosts' }));
    expect(handlers.onOpenHosts).toHaveBeenCalled();
  });

  it('o host da barra inferior abre um terminal SSH cadastrado (antes ficava na sidebar)', async () => {
    const handlers = setup();
    fireEvent.click(await screen.findByRole('button', { name: /Host: Local/ }));
    fireEvent.click(await screen.findByRole('button', { name: /VPS prod/ }));
    expect(handlers.onOpenSshTerminal).toHaveBeenCalledWith('ssh-1');
  });

  it('host SSH com falha de teste mostra erro real', async () => {
    mocks.testSshConnection.mockRejectedValue('Falha no teste SSH: host desconhecido');
    setup({ project: { ...project, path: 'ssh://ssh-1/srv/app' } });
    fireEvent.click(await screen.findByRole('button', { name: /Host: SSH/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Testar conexão' }));
    expect(await screen.findByText(/host desconhecido/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Host: SSH: VPS prod, falha na conexão/ })).toBeInTheDocument();
  });

  it('alerta de atualização e preferências de itens visíveis persistem', async () => {
    const handlers = setup({ updateVersion: '0.2.0' });
    fireEvent.click(await screen.findByRole('button', { name: /Atualização 0\.2\.0/ }));
    expect(handlers.onOpenUpdate).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Personalizar barra|Mais/ }));
    expect(screen.queryByRole('menuitemcheckbox', { name: 'Agentes e cotas' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Alertas' }));
    expect(JSON.parse(localStorage.getItem('cactos-ide.status-bar.v1')!).alerts).toBe(false);
  });
});
