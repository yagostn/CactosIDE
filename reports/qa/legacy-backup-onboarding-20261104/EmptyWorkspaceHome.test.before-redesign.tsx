import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { EmptyWorkspaceHome } from './EmptyWorkspaceHome';

const mocks = vi.hoisted(() => ({ readGitSetup: vi.fn(), gitBranches: vi.fn(), gitRemoteUrl: vi.fn() }));
vi.mock('../setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../setup-service')>()), readGitSetup: mocks.readGitSetup }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, gitBranches: mocks.gitBranches, gitRemoteUrl: mocks.gitRemoteUrl }));

const project = (id: string, name: string, path: string) => ({ id, name, path, createdAt: '', updatedAt: '' }) as Project;
const base = { projects: [] as Project[], pendingSetup: [] as string[], error: null, busy: null, onAction: vi.fn(), onOpenProject: vi.fn(), onOpenSettings: vi.fn(), onContinueSetup: vi.fn(), onPersonalize: vi.fn(), onDismissError: vi.fn() };

describe('EmptyWorkspaceHome (sem sidebars)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readGitSetup.mockResolvedValue({ gitInstalled: true, gitVersion: 'git version 2', userName: null, userEmail: null, ghInstalled: false, ghAuthenticated: false });
    mocks.gitBranches.mockResolvedValue([{ name: 'main', current: true }]);
    mocks.gitRemoteUrl.mockResolvedValue('https://github.com/acme/api.git');
  });

  it('sem projetos: ações principais, estado vazio e nenhuma navegação lateral', async () => {
    render(<EmptyWorkspaceHome {...base} />);
    expect(screen.getByRole('heading', { name: 'Bem-vindo ao Cactos IDE' })).toBeInTheDocument();
    for (const name of ['Abrir pasta', 'Clonar repositório', 'Criar projeto', 'Conectar a um host SSH']) {
      expect(screen.getByRole('button', { name: new RegExp(name) })).toBeEnabled();
    }
    expect(screen.getByText(/ainda não abriu nenhum projeto/)).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(base.onAction).not.toHaveBeenCalled();
  });

  it('cada card dispara apenas sua ação explícita', () => {
    render(<EmptyWorkspaceHome {...base} />);
    fireEvent.click(screen.getByRole('button', { name: /Criar projeto/ }));
    fireEvent.click(screen.getByRole('button', { name: /Conectar a um host SSH/ }));
    expect(base.onAction.mock.calls.map(([action]) => action)).toEqual(['create', 'ssh']);
  });

  it('recentes mostram nome, caminho, branch e reabrem; projetos SSH aparecem como SSH', async () => {
    render(<EmptyWorkspaceHome {...base} projects={[project('1', 'api', '/work/api'), project('2', 'infra', 'ssh://vps/srv/infra')]} />);
    expect(await screen.findByText('main')).toBeInTheDocument();
    expect(screen.getByText('/work/api')).toBeInTheDocument();
    expect(screen.getByText('SSH · vps/srv/infra')).toBeInTheDocument();
    expect(mocks.gitBranches).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reabrir api' }));
    expect(base.onOpenProject).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }));
  });

  it('integrações pendentes oferecem continuar a configuração; erro pode ser dispensado', () => {
    render(<EmptyWorkspaceHome {...base} pendingSetup={['Trello', 'Notion']} error="Pasta inexistente" />);
    expect(screen.getByRole('status')).toHaveTextContent('Configuração pendente (2): Trello, Notion');
    fireEvent.click(screen.getByRole('button', { name: 'Continuar configuração' }));
    expect(base.onContinueSetup).toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Pasta inexistente');
    fireEvent.click(screen.getByRole('button', { name: 'Dispensar' }));
    expect(base.onDismissError).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Personalizar IDE/ }));
    expect(base.onPersonalize).toHaveBeenCalled();
  });

  it('Git ausente avisa e desabilita apenas o clone', async () => {
    mocks.readGitSetup.mockResolvedValue({ gitInstalled: false, gitVersion: null, userName: null, userEmail: null, ghInstalled: false, ghAuthenticated: false });
    render(<EmptyWorkspaceHome {...base} />);
    expect(await screen.findByText(/Git não foi encontrado/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Clonar repositório/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Abrir pasta/ })).toBeEnabled();
  });
});
