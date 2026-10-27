import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Search } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { SearchHubDialog } from './SearchHubDialog';
import { SETTINGS_CATEGORIES } from '../settings/catalog';

const mocks = vi.hoisted(() => ({ listAgentSessions: vi.fn(), gitWorktrees: vi.fn() }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), ...mocks }));

const project: Project = { id: 'p1', name: 'Cactos', path: '/tmp/cactos', createdAt: '', updatedAt: '' };
const session = { id: 's1', agentId: 'codex', projectPath: project.path, cwd: project.path, externalSessionId: null, status: 'idle', sandbox: 'read-only', createdAt: '2026-10-26T10:00:00.000Z', startedAt: '2026-10-26T10:00:00.000Z', endedAt: null, preview: 'Corrigir busca global' };

function renderDialog() {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    projects: [project],
    tabs: [{ id: 't1', kind: 'terminal' as const, projectId: 'p1', workspaceId: null, title: 'Terminal Cactos', cwd: '/tmp/cactos', sessionId: 'pty-1' }],
    activeTabId: 't1',
    actions: [{ id: 'new-terminal', label: 'Novo terminal', icon: Search, run: vi.fn() }],
    settings: SETTINGS_CATEGORIES,
    onSelectChat: vi.fn(),
    onSelectTerminal: vi.fn(),
    onSelectProject: vi.fn(),
    onSelectWorktree: vi.fn(),
    onOpenSettings: vi.fn(),
  };
  render(<SearchHubDialog {...props} />);
  return props;
}

describe('SearchHubDialog', () => {
  beforeEach(() => {
    mocks.listAgentSessions.mockResolvedValue([session]);
    mocks.gitWorktrees.mockResolvedValue([
      { path: project.path, head: 'abc', branch: 'refs/heads/main', bare: false },
      { path: '/tmp/cactos-feature', head: 'def', branch: 'refs/heads/feature/busca', bare: false },
    ]);
  });

  it('mostra conversas, abas de terminal e worktrees locais', async () => {
    renderDialog();
    expect(await screen.findByText('Corrigir busca global')).toBeInTheDocument();
    expect(screen.getByText('Terminal Cactos · cactos')).toBeInTheDocument();
    expect(screen.getByText('feature/busca')).toBeInTheDocument();
  });

  it('abre a conversa selecionada e pesquisa configurações/ações', async () => {
    const props = renderDialog();
    fireEvent.click(await screen.findByRole('button', { name: /Corrigir busca global/ }));
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
    expect(props.onSelectChat).toHaveBeenCalledWith(project, 's1');
    fireEvent.change(screen.getByRole('textbox', { name: /Buscar chats/ }), { target: { value: 'aparência' } });
    expect(await screen.findByRole('button', { name: /Aparência/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Aparência/ }));
    expect(props.onOpenSettings).toHaveBeenCalledWith('appearance');
  });

  it('abre o primeiro resultado com Enter', async () => {
    const props = renderDialog();
    const input = screen.getByRole('textbox', { name: /Buscar chats/ });
    fireEvent.change(input, { target: { value: 'corrigir busca' } });
    await screen.findByText('Corrigir busca global');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
    expect(props.onSelectChat).toHaveBeenCalledWith(project, 's1');
  });

  it('filtra por categoria sem incluir tipos de resultado de fora do filtro', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /Filtro/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Worktrees' }));
    await waitFor(() => expect(screen.getByText('feature/busca')).toBeInTheDocument());
    expect(screen.queryByText('Corrigir busca global')).not.toBeInTheDocument();
    expect(screen.queryByText('Terminal Cactos · cactos')).not.toBeInTheDocument();
  });
});
