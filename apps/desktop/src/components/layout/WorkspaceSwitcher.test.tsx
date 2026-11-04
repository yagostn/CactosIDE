import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CactosUser } from '../../lib/auth-client';
import { PERSONAL_TENANT, type Tenant } from '../../lib/tenancy';
import { useTenancyStore } from '../../stores/tenancy-store';
import { CactosAuthContext } from '../AuthGate';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

const org: Tenant = {
  id: 'org:a',
  kind: 'organization',
  name: 'Aja Sistemas',
  remoteOrgId: 'a',
  role: 'ADMIN',
};
const mocks = vi.hoisted(() => ({
  fetchRemoteWorkspaces: vi.fn(),
  syncTenants: vi.fn(),
  listTenants: vi.fn(),
  activeTenant: vi.fn(),
  setActiveTenant: vi.fn(),
  createLocalWorkspace: vi.fn(),
  syncOrganizationPolicies: vi.fn(),
}));
vi.mock('../../lib/tenancy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/tenancy')>()),
  ...mocks,
}));

const user = { id: 'u', name: 'Ana', email: 'ana@x.com' } as CactosUser;

beforeEach(() => {
  vi.clearAllMocks();
  useTenancyStore.setState({ active: null, tenants: [], revision: 0 });
  mocks.fetchRemoteWorkspaces.mockResolvedValue([]);
  mocks.syncTenants.mockResolvedValue([PERSONAL_TENANT]);
  mocks.listTenants.mockResolvedValue([PERSONAL_TENANT]);
  mocks.activeTenant.mockResolvedValue(PERSONAL_TENANT);
});

describe('WorkspaceSwitcher', () => {
  it('sem login permite criar espaço local, mas não oferece organização', async () => {
    render(
      <CactosAuthContext.Provider value={null}>
        <WorkspaceSwitcher />
      </CactosAuthContext.Provider>,
    );
    await waitFor(() => expect(mocks.syncTenants).toHaveBeenCalledWith([]));
    expect(mocks.fetchRemoteWorkspaces).toHaveBeenCalledWith(false);
    fireEvent.click(await screen.findByRole('button', { name: /Pessoal/ }));
    expect(await screen.findAllByRole('menuitem')).toHaveLength(2);
    expect(screen.getByRole('menuitem', { name: 'Criar espaço local' })).toBeInTheDocument();
    expect(screen.queryByText('Criar organização')).toBeNull();
  });

  it('cria espaço local, ativa-o e permite voltar ao Pessoal', async () => {
    const local: Tenant = { id: 'local:nova', kind: 'personal', name: 'Equipe A', remoteOrgId: null, role: 'OWNER' };
    mocks.createLocalWorkspace.mockResolvedValue(local);
    mocks.listTenants.mockResolvedValue([PERSONAL_TENANT, local]);
    mocks.setActiveTenant.mockImplementation(async (id: string) => id === local.id ? local : PERSONAL_TENANT);
    render(<CactosAuthContext.Provider value={null}><WorkspaceSwitcher /></CactosAuthContext.Provider>);
    fireEvent.click(await screen.findByRole('button', { name: /Pessoal/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Criar espaço local' }));
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Equipe A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar' }));
    await waitFor(() => expect(mocks.createLocalWorkspace).toHaveBeenCalledWith('Equipe A'));
    await waitFor(() => expect(screen.getByRole('button', { name: /Equipe A/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Equipe A/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pessoal' }));
    await waitFor(() => expect(mocks.setActiveTenant).toHaveBeenLastCalledWith('personal'));
  });

  it('logado lista as organizações e trocar de Workspace incrementa a revisão', async () => {
    mocks.fetchRemoteWorkspaces.mockResolvedValue([
      { id: 'a', kind: 'organization', name: org.name, role: 'ADMIN' },
    ]);
    mocks.syncTenants.mockResolvedValue([PERSONAL_TENANT, org]);
    mocks.listTenants.mockResolvedValue([PERSONAL_TENANT, org]);
    mocks.setActiveTenant.mockResolvedValue(org);
    render(
      <CactosAuthContext.Provider value={user}>
        <WorkspaceSwitcher />
      </CactosAuthContext.Provider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /Pessoal/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Aja Sistemas/ }));
    await waitFor(() => expect(mocks.setActiveTenant).toHaveBeenCalledWith('org:a'));
    await waitFor(() => expect(useTenancyStore.getState().revision).toBe(1));
    expect(useTenancyStore.getState().active?.id).toBe('org:a');
  });

  it('mesmo logado oferece apenas criação local, preservando organizações existentes na lista', async () => {
    mocks.fetchRemoteWorkspaces.mockResolvedValue([{ id: 'a', kind: 'organization', name: org.name, role: 'OWNER' }]);
    mocks.syncTenants.mockResolvedValue([PERSONAL_TENANT, org]);
    mocks.listTenants.mockResolvedValue([PERSONAL_TENANT, org]);
    render(<CactosAuthContext.Provider value={user}><WorkspaceSwitcher /></CactosAuthContext.Provider>);
    fireEvent.click(await screen.findByRole('button', { name: /Pessoal/ }));
    expect(await screen.findByRole('menuitem', { name: org.name })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Criar espaço local' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Criar organização' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Entrar com convite' })).not.toBeInTheDocument();
  });

  it('não exibe no seletor o aviso de rota de organizações ausente', async () => {
    mocks.fetchRemoteWorkspaces.mockRejectedValue(new Error('Este servidor ainda não oferece organizações. Espaços locais continuam disponíveis.'));
    render(<CactosAuthContext.Provider value={user}><WorkspaceSwitcher /></CactosAuthContext.Provider>);
    fireEvent.click(await screen.findByRole('button', { name: /Pessoal/ }));
    expect(await screen.findByRole('menuitem', { name: 'Criar espaço local' })).toBeInTheDocument();
    expect(screen.queryByText(/Este servidor ainda não oferece organizações/)).not.toBeInTheDocument();
  });

  it('se a API cair, mantém os Workspaces locais e mostra o aviso', async () => {
    mocks.fetchRemoteWorkspaces.mockRejectedValue(new Error('API fora do ar'));
    render(
      <CactosAuthContext.Provider value={user}>
        <WorkspaceSwitcher />
      </CactosAuthContext.Provider>,
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Pessoal/ })).toHaveAttribute(
        'title',
        'API fora do ar',
      ),
    );
    expect(mocks.syncTenants).not.toHaveBeenCalled();
  });
});

describe('WorkspaceSwitcher na Home (variante "home")', () => {
  const local: Tenant = { id: 'local:nova', kind: 'personal', name: 'Equipe A', remoteOrgId: null, role: 'OWNER' };
  const open = async () => fireEvent.click(await screen.findByRole('button', { name: /Pessoal/ }));
  const renderHome = (signed = true) => render(<CactosAuthContext.Provider value={signed ? user : null}><WorkspaceSwitcher variant="home" /></CactosAuthContext.Provider>);

  it('separa "Seus espaços" (pessoal e locais) de "Equipes", com etiqueta discreta, e oferece criar espaço', async () => {
    mocks.fetchRemoteWorkspaces.mockResolvedValue([{ id: 'a', kind: 'organization', name: 'Aja Sistemas', role: 'ADMIN' }]);
    mocks.syncTenants.mockResolvedValue([PERSONAL_TENANT, local, org]);
    mocks.listTenants.mockResolvedValue([PERSONAL_TENANT, local, org]);
    renderHome();
    await open();
    expect(await screen.findByText('Seus espaços')).toBeInTheDocument();
    expect(screen.getByText('Equipes')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Pessoal/ })).toHaveTextContent(/^Pessoal$/); // sem etiqueta redundante
    expect(screen.getByRole('menuitem', { name: /Equipe A/ })).toHaveTextContent('Local');
    expect(screen.getByRole('menuitem', { name: /Aja Sistemas/ })).toHaveTextContent('Equipe');
    expect(screen.getByRole('menuitem', { name: 'Criar espaço de trabalho' })).toBeInTheDocument();
    // a seleção atual é indicada e o gatilho é o mesmo da sidebar, com a variante visual da Home
    expect(screen.getByRole('button', { name: /Pessoal/ })).toHaveClass('cx-workspace-switcher--home');
  });

  it('só com o Workspace Pessoal: lista um espaço, sem grupo de equipes', async () => {
    renderHome(false);
    await open();
    expect(await screen.findByText('Seus espaços')).toBeInTheDocument();
    expect(screen.queryByText('Equipes')).not.toBeInTheDocument();
    expect(screen.getAllByRole('menuitem')).toHaveLength(2);
  });

  it('escolher um espaço ativa no backend, atualiza o estado compartilhado e dispara a recarga das listas (revision)', async () => {
    mocks.syncTenants.mockResolvedValue([PERSONAL_TENANT, local]);
    mocks.listTenants.mockResolvedValue([PERSONAL_TENANT, local]);
    mocks.setActiveTenant.mockResolvedValue(local);
    renderHome();
    await open();
    const before = useTenancyStore.getState().revision;
    fireEvent.click(await screen.findByRole('menuitem', { name: /Equipe A/ }));
    await waitFor(() => expect(mocks.setActiveTenant).toHaveBeenCalledWith('local:nova'));
    await waitFor(() => expect(useTenancyStore.getState().revision).toBe(before + 1));
    expect(useTenancyStore.getState().active?.id).toBe('local:nova');
  });

  it('troca rápida: uma segunda escolha durante a troca em andamento é ignorada', async () => {
    mocks.syncTenants.mockResolvedValue([PERSONAL_TENANT, local, org]);
    mocks.listTenants.mockResolvedValue([PERSONAL_TENANT, local, org]);
    let finish: (tenant: Tenant) => void = () => undefined;
    mocks.setActiveTenant.mockImplementation(() => new Promise<Tenant>((resolve) => { finish = resolve; }));
    renderHome();
    await open();
    fireEvent.click(await screen.findByRole('menuitem', { name: /Equipe A/ }));
    await waitFor(() => expect(mocks.setActiveTenant).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: /Pessoal/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Aja Sistemas/ }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.setActiveTenant).toHaveBeenCalledTimes(1);
    finish(local);
    await waitFor(() => expect(useTenancyStore.getState().active?.id).toBe('local:nova'));
  });

  it('criar espaço usa o mesmo fluxo existente, seleciona o novo e atualiza a lista', async () => {
    mocks.createLocalWorkspace.mockResolvedValue(local);
    mocks.listTenants.mockResolvedValue([PERSONAL_TENANT, local]);
    mocks.setActiveTenant.mockResolvedValue(local);
    renderHome();
    await open();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Criar espaço de trabalho' }));
    fireEvent.change(await screen.findByLabelText('Nome'), { target: { value: 'Equipe A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar' }));
    await waitFor(() => expect(mocks.createLocalWorkspace).toHaveBeenCalledWith('Equipe A'));
    await waitFor(() => expect(useTenancyStore.getState().active?.id).toBe('local:nova'));
  });

  it('offline: mantém os espaços conhecidos e mostra o aviso no menu, sem apagar o acesso', async () => {
    mocks.fetchRemoteWorkspaces.mockRejectedValue(new Error('Sem conexão com a API.'));
    mocks.listTenants.mockResolvedValue([PERSONAL_TENANT, local]);
    renderHome();
    await open();
    expect(await screen.findByText('Sem conexão com a API.')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Equipe A/ })).toBeInTheDocument();
  });

  it('acesso revogado: se o backend volta ao Pessoal na sincronização, o seletor mostra o Pessoal e recarrega as listas', async () => {
    useTenancyStore.setState({ active: org, tenants: [PERSONAL_TENANT, org], revision: 0 });
    mocks.syncTenants.mockResolvedValue([PERSONAL_TENANT]);
    mocks.activeTenant.mockResolvedValue(PERSONAL_TENANT);
    renderHome();
    await waitFor(() => expect(useTenancyStore.getState().active?.id).toBe('personal'));
    expect(useTenancyStore.getState().revision).toBe(1);
    expect(screen.getByRole('button', { name: /Pessoal/ })).toBeInTheDocument();
  });
});
