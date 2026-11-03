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
  createOrganization: vi.fn(),
  syncOrganizationPolicies: vi.fn(),
  acceptInvite: vi.fn(),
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
  it('sem login mostra só o Pessoal, sincroniza lista vazia e não oferece criar organização', async () => {
    render(
      <CactosAuthContext.Provider value={null}>
        <WorkspaceSwitcher />
      </CactosAuthContext.Provider>,
    );
    await waitFor(() => expect(mocks.syncTenants).toHaveBeenCalledWith([]));
    expect(mocks.fetchRemoteWorkspaces).toHaveBeenCalledWith(false);
    fireEvent.click(await screen.findByRole('button', { name: /Pessoal/ }));
    expect(await screen.findAllByRole('menuitem')).toHaveLength(1);
    expect(screen.queryByText('Criar organização')).toBeNull();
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
