import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitWorktree, Project, SshConnection, Workspace } from '@cactos-ide/shared-types';
import type { CactosUser } from '../../lib/auth-client';
import { CactosAuthContext } from '../AuthGate';
import { TooltipProvider } from '../shared/Tooltip';
import { Sidebar } from './Sidebar';

const mocks = vi.hoisted(() => ({
  listSshConnections: vi.fn(async (): Promise<SshConnection[]> => []),
  gitWorktrees: vi.fn(async (): Promise<GitWorktree[]> => []),
  gitRemoteUrl: vi.fn(async (): Promise<string | null> => null),
}));
vi.mock('../../lib/runtime', () => mocks);

const project: Project = { id: 'project-1', name: 'Projeto Alpha', path: '/tmp/alpha', createdAt: '', updatedAt: '' };
const workspace: Workspace = { id: 'workspace-1', projectId: project.id, name: 'Principal', layout: 'default', createdAt: '', updatedAt: '' };

async function renderSidebar(overrides: Partial<ComponentProps<typeof Sidebar>> = {}, user: CactosUser | null = null) {
  const props: ComponentProps<typeof Sidebar> = {
    activeKind: 'canvas',
    tasksActive: false,
    projects: [project],
    activeProject: project,
    workspacesByProject: { [project.id]: [workspace] },
    activeWorkspace: workspace,
    agentSessions: [],
    onSearch: vi.fn(),
    onOpenTasks: vi.fn(),
    onOpenKind: vi.fn(),
    onNewInstance: vi.fn(),
    onProjectSelect: vi.fn(),
    onWorkspaceSelect: vi.fn(),
    onCreateWorkspace: vi.fn(),
    onAddProject: vi.fn(),
    onCreateWorktree: vi.fn(),
    onOpenWorktreeTerminal: vi.fn(),
    onOpenWorktreeAsProject: vi.fn(),
    onOpenAgents: vi.fn(),
    onOpenAgentSession: vi.fn(),
    onOpenCliAgentTab: vi.fn(),
    onOpenSettings: vi.fn(),
    onRestart: vi.fn(),
    ...overrides,
  };
  render(
    <TooltipProvider>
      <CactosAuthContext.Provider value={user}>
        <Sidebar {...props} />
      </CactosAuthContext.Provider>
    </TooltipProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return props;
}

describe('Sidebar', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.listSshConnections.mockResolvedValue([]);
    mocks.gitWorktrees.mockResolvedValue([]);
    mocks.gitRemoteUrl.mockResolvedValue(null);
  });

  it('marca o item de navegação selecionado e abre o modo existente sem criar instância', async () => {
    const props = await renderSidebar({ activeKind: 'terminal' });
    expect(screen.queryByRole('button', { name: 'Início' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Terminal' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Canvas' })).not.toHaveAttribute('aria-current');
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
    expect(props.onOpenKind).toHaveBeenCalledWith('chat');
    expect(props.onNewInstance).not.toHaveBeenCalled();
  });

  it('mostra o seletor de espaço depois da navegação e antes dos projetos', async () => {
    await renderSidebar();
    const nav = screen.getByRole('navigation', { name: 'Navegação principal' });
    const switcher = screen.getByRole('button', { name: /Pessoal/ });
    expect(nav.nextElementSibling).toContainElement(switcher);
    expect(nav.nextElementSibling).toHaveTextContent('Espaço atual');
    expect(nav.nextElementSibling?.nextElementSibling).toBeNull();
    expect(screen.getByRole('region', { name: 'Projetos' })).toBeInTheDocument();
  });

  it('o botão + de Canvas, Terminal e Chat cria instâncias novas', async () => {
    const props = await renderSidebar();
    for (const label of ['Canvas', 'Terminal', 'Chat']) fireEvent.click(screen.getByRole('button', { name: `Novo ${label}` }));
    expect(vi.mocked(props.onNewInstance).mock.calls.map(([kind]) => kind)).toEqual(['canvas', 'terminal', 'chat']);
    expect(screen.queryByRole('button', { name: 'Novo Início' })).not.toBeInTheDocument();
  });

  it('mostra a contagem real de projetos e um estado vazio honesto', async () => {
    await renderSidebar({ projects: [], activeProject: null, workspacesByProject: {} });
    expect(screen.getByText('Nenhum projeto')).toBeInTheDocument();
    expect(screen.getByLabelText('0 projetos')).toBeInTheDocument();
  });

  it('lista worktrees Git reais com branch, badge primária e host', async () => {
    localStorage.setItem('cactos-ide.workspace-options.v1', JSON.stringify({ groupBy: 'none' }));
    mocks.gitWorktrees.mockResolvedValue([
      { path: '/tmp/alpha', head: 'abc', branch: 'refs/heads/main', bare: false },
      { path: '/tmp/alpha-feat', head: 'def', branch: 'refs/heads/feat/x', bare: false },
    ]);
    await renderSidebar();
    expect(await screen.findByText('main')).toBeInTheDocument();
    expect(screen.getByText('primária')).toBeInTheDocument();
    expect(screen.getByText('feat/x')).toBeInTheDocument();
    expect(screen.getAllByText('Local').length).toBeGreaterThan(0);
  });

  it('abre o menu do worktree e entrega a ação de terminal com o caminho real', async () => {
    localStorage.setItem('cactos-ide.workspace-options.v1', JSON.stringify({ groupBy: 'none' }));
    mocks.gitWorktrees.mockResolvedValue([{ path: '/tmp/alpha-feat', head: 'def', branch: 'refs/heads/feat/x', bare: false }]);
    const props = await renderSidebar();
    await screen.findByText('feat/x');
    fireEvent.click(screen.getByRole('button', { name: 'Ações de feat/x' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Abrir terminal aqui' }));
    expect(props.onOpenWorktreeTerminal).toHaveBeenCalledWith(project, '/tmp/alpha-feat');
  });

  it('o menu do worktree oferece iniciar agente (sala de agentes), como o antigo "Iniciar agente"', async () => {
    mocks.gitWorktrees.mockResolvedValue([{ path: '/tmp/alpha', head: 'a', branch: 'refs/heads/main', bare: false }]);
    const props = await renderSidebar();
    await screen.findByText('main');
    fireEvent.click(screen.getByRole('button', { name: 'Ações de main' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Iniciar agente/ }));
    expect(props.onOpenAgents).toHaveBeenCalled();
  });

  it('seleciona o canvas real dentro do projeto', async () => {
    const props = await renderSidebar();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Principal' }));
    expect(props.onWorkspaceSelect).toHaveBeenCalledWith(workspace, project);
  });

  it('recolhe e expande projetos', async () => {
    await renderSidebar();
    expect(screen.getByText('Principal')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Recolher Projeto Alpha/ }));
    expect(screen.queryByText('Principal')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Expandir Projeto Alpha/ }));
    expect(screen.getByText('Principal')).toBeInTheDocument();
  });

  it('filtros do menu de opções persistem e escondem a branch padrão', async () => {
    localStorage.setItem('cactos-ide.workspace-options.v1', JSON.stringify({ groupBy: 'none' }));
    mocks.gitWorktrees.mockResolvedValue([
      { path: '/tmp/alpha', head: 'abc', branch: 'refs/heads/main', bare: false },
      { path: '/tmp/alpha-feat', head: 'def', branch: 'refs/heads/feat/x', bare: false },
    ]);
    await renderSidebar();
    await screen.findByText('feat/x');
    fireEvent.click(screen.getByRole('button', { name: 'Opções do espaço de trabalho' }));
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: /Ocultar branch padrão/ }));
    await waitFor(() => expect(screen.queryByText('primária')).not.toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem('cactos-ide.workspace-options.v1')!).hideDefaultBranch).toBe(true);
    const menu = screen.getByRole('menu', { name: 'Opções do espaço de trabalho' });
    expect(within(menu).queryByText('Indisponível')).not.toBeInTheDocument();
    expect(within(menu).queryByRole('radio', { name: 'PR' })).not.toBeInTheDocument();
  });

  it('não repete o bloco de host acima da conta (o host fica na barra inferior)', async () => {
    await renderSidebar();
    expect(screen.queryByRole('button', { name: /Abrir ambiente/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Nesta máquina')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Configurações' })).toBeInTheDocument();
  });

  it('exibe nome e iniciais da conta autenticada e oferece configurações e ajuda', async () => {
    const props = await renderSidebar({}, { id: 'u2', name: 'Ana Costa', email: 'ana@example.test', role: 'user', emailVerified: true });
    expect(screen.getByText('Ana Costa')).toBeInTheDocument();
    expect(screen.getByText('AC')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Configurações' }));
    expect(props.onOpenSettings).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Ajuda e atalhos' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Atalhos de teclado' }));
    expect(props.onOpenSettings).toHaveBeenCalledWith('shortcuts');
  });
});
