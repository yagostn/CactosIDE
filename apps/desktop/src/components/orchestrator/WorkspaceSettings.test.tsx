import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrchAgent } from '../../lib/orchestrator';
import { useTenancyStore } from '../../stores/tenancy-store';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
import { WorkspaceSettings } from './WorkspaceSettings';

const agents = [
  { id: 'codex', installed: true, orchestrable: true },
  { id: 'claude', installed: true, orchestrable: true },
] as unknown as OrchAgent[];
const personal = {
  id: 'personal',
  kind: 'personal',
  name: 'Pessoal',
  remoteOrgId: null,
  role: 'OWNER',
} as const;
const profile = {
  allowedAgents: [],
  maxConcurrency: null,
  requireApprovalForSensitive: true,
  restrictedDirs: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  invoke.mockImplementation(async (cmd: string) =>
    cmd === 'profile_get' ? profile : cmd === 'workspace_memory_list' ? [] : undefined,
  );
});

describe('WorkspaceSettings', () => {
  it('carrega perfil e contexto reais do Workspace ativo e salva contexto', async () => {
    useTenancyStore.setState({ active: personal, tenants: [personal], revision: 0 });
    render(<WorkspaceSettings agents={agents} />);
    expect(await screen.findByText(/Perfil de orquestração — Pessoal/)).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith('profile_get', { tenantId: 'personal' });
    fireEvent.change(screen.getByLabelText('Título do contexto'), {
      target: { value: 'Convenção' },
    });
    fireEvent.change(screen.getByLabelText('Conteúdo do contexto'), {
      target: { value: 'Usar pnpm' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar contexto' }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('workspace_memory_save', {
        tenantId: 'personal',
        input: { kind: 'convention', title: 'Convenção', content: 'Usar pnpm', tags: [] },
      }),
    );
  });

  it('papel VIEWER em organização só lê: sem edição de perfil nem de contexto', async () => {
    const org = {
      id: 'org:a',
      kind: 'organization',
      name: 'Aja',
      remoteOrgId: 'a',
      role: 'VIEWER',
    } as const;
    useTenancyStore.setState({ active: org, tenants: [org], revision: 0 });
    render(<WorkspaceSettings agents={agents} />);
    expect(await screen.findByText(/só permite leitura/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Salvar contexto' })).toBeNull();
    expect(screen.getByLabelText('Diretórios restritos')).toBeDisabled();
  });
});
