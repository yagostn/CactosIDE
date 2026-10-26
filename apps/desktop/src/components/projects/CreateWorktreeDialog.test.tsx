import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { CreateWorktreeDialog } from './CreateWorktreeDialog';

const project: Project = { id: 'p1', name: 'IDE N8N', path: '/work/ide', createdAt: '', updatedAt: '' };
const remoteProject: Project = { id: 'p2', name: 'Remoto', path: 'ssh://ssh-1/srv/app', createdAt: '', updatedAt: '' };
const mocks = vi.hoisted(() => ({
  gitBranches: vi.fn(),
  gitWorktrees: vi.fn(),
  gitStatus: vi.fn(),
  githubAuthStatus: vi.fn(),
  githubPullRequests: vi.fn(),
  detectAgents: vi.fn(),
  gitFetch: vi.fn(),
  gitCreateWorktree: vi.fn(),
}));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), ...mocks }));

async function open(projects = [project], initialProjectId = 'p1') {
  const onCreated = vi.fn();
  const onOpenChange = vi.fn();
  render(<CreateWorktreeDialog open onOpenChange={onOpenChange} projects={projects} initialProjectId={initialProjectId} onCreated={onCreated} />);
  await act(async () => {
    await Promise.resolve();
  });
  return { onCreated, onOpenChange };
}

describe('CreateWorktreeDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.gitBranches.mockResolvedValue([{ name: 'main', current: true }, { name: 'develop', current: false }]);
    mocks.gitWorktrees.mockResolvedValue([{ path: '/work/ide', head: 'a', branch: 'refs/heads/main', bare: false }]);
    mocks.gitStatus.mockResolvedValue({ branch: 'main', upstream: null, ahead: 0, behind: 0, changes: [{ path: 'a.ts', indexStatus: ' ', worktreeStatus: 'M', conflicted: false }] });
    mocks.githubAuthStatus.mockResolvedValue({ installed: true, authenticated: false, user: null });
    mocks.githubPullRequests.mockResolvedValue([]);
    mocks.detectAgents.mockResolvedValue([{ id: 'codex', provider: 'codex', displayName: 'Codex', executable: 'codex', installed: true, version: '1', capabilities: [], protocol: 'x' }]);
    mocks.gitCreateWorktree.mockImplementation(async (_project: string, path: string, branch: string) => ({ path: `/work/${path}`, branch, head: 'h', bare: false }));
  });

  it('cria um worktree em nova branch a partir da base escolhida', async () => {
    const { onCreated, onOpenChange } = await open();
    fireEvent.click(screen.getByRole('tab', { name: /Nome/ }));
    fireEvent.change(screen.getByLabelText('Nome da nova branch'), { target: { value: 'Corrige login OAuth' } });
    expect(screen.getByText('corrige-login-oauth')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Branch base'), { target: { value: 'develop' } });
    fireEvent.click(screen.getByRole('button', { name: /Criar worktree/ }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(mocks.gitCreateWorktree).toHaveBeenCalledWith('/work/ide', 'ide-corrige-login-oauth', 'corrige-login-oauth', 'develop');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('impede criar worktree em branch já aberta em outro worktree', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: /Nome/ }));
    fireEvent.change(screen.getByLabelText('Nome da nova branch'), { target: { value: 'main' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/já está aberta em outro worktree/);
    expect(screen.getByRole('button', { name: /Criar worktree/ })).toBeDisabled();
  });

  it('avisa sobre alterações não commitadas que não serão copiadas', async () => {
    await open();
    expect(await screen.findByText(/1 alteração não commitada/)).toBeInTheDocument();
  });

  it('modo GitHub explica a falta de autenticação em vez de simular PRs', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: /GitHub/ }));
    expect(await screen.findByText(/gh auth login/)).toBeInTheDocument();
  });

  it('modo inteligente reconhece #número apenas com GitHub autenticado', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Nome, número de PR ou branch'), { target: { value: '#42' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/GitHub CLI/);
    expect(screen.getByRole('button', { name: /Criar worktree/ })).toBeDisabled();
  });

  it('projetos remotos informam a limitação real do backend', async () => {
    await open([remoteProject], 'p2');
    expect(screen.getByRole('alert')).toHaveTextContent(/SSH ainda não são suportados/);
    expect(screen.getByRole('button', { name: /Criar worktree/ })).toBeDisabled();
    expect(mocks.gitBranches).not.toHaveBeenCalled();
  });
});
