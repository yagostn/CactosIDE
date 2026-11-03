import { invoke } from '@tauri-apps/api/core';
import { cactosAuthConfigured, cactosSessionHeaders, cactosApiUrl } from './auth-client';
import { isTauriRuntime } from './runtime';

export type TenantRole = 'VIEWER' | 'DEVELOPER' | 'ADMIN' | 'OWNER';
export type Tenant = {
  id: string;
  kind: 'personal' | 'organization';
  name: string;
  remoteOrgId: string | null;
  role: TenantRole;
};
export type RemoteWorkspace = { id: string; kind: string; name: string; role: string };

export const PERSONAL_TENANT: Tenant = {
  id: 'personal',
  kind: 'personal',
  name: 'Pessoal',
  remoteOrgId: null,
  role: 'OWNER',
};

export async function listTenants(): Promise<Tenant[]> {
  return isTauriRuntime ? invoke<Tenant[]>('tenancy_list') : [PERSONAL_TENANT];
}
export async function activeTenant(): Promise<Tenant> {
  return isTauriRuntime ? invoke<Tenant>('tenancy_active') : PERSONAL_TENANT;
}
export async function setActiveTenant(tenantId: string): Promise<Tenant> {
  if (!isTauriRuntime) return PERSONAL_TENANT;
  return invoke<Tenant>('tenancy_set_active', { tenantId });
}
export async function syncTenants(workspaces: RemoteWorkspace[]): Promise<Tenant[]> {
  return isTauriRuntime ? invoke<Tenant[]>('tenancy_sync', { workspaces }) : [PERSONAL_TENANT];
}

/** Organizações reais do usuário na API. Sem sessão/URL configurada, não faz chamada de rede. */
export async function fetchRemoteWorkspaces(signedIn: boolean): Promise<RemoteWorkspace[]> {
  if (!signedIn || !cactosAuthConfigured) return [];
  const response = await fetch(`${cactosApiUrl}/api/workspaces`, {
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...cactosSessionHeaders() },
  });
  if (!response.ok) throw new Error('Não foi possível carregar seus Workspaces.');
  return ((await response.json()) as { workspaces: RemoteWorkspace[] }).workspaces;
}

export async function createOrganization(name: string): Promise<void> {
  const response = await fetch(`${cactosApiUrl}/api/orgs`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...cactosSessionHeaders() },
    body: JSON.stringify({ name }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? 'Não foi possível criar a organização.');
  }
}

/** Aceita um convite recebido por e-mail (ou repassado pelo administrador). */
export async function acceptInvite(token: string): Promise<void> {
  const response = await fetch(`${cactosApiUrl}/api/invites/accept`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...cactosSessionHeaders() },
    body: JSON.stringify({ token: token.trim() }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? 'Convite inválido ou expirado.');
  }
}

/** Busca a política de cada organização na API e guarda o piso localmente para os executores Rust. */
export async function syncOrganizationPolicies(workspaces: RemoteWorkspace[]): Promise<void> {
  if (!isTauriRuntime || !cactosAuthConfigured) return;
  for (const workspace of workspaces.filter((item) => item.kind === 'organization')) {
    try {
      const response = await fetch(
        `${cactosApiUrl}/api/orgs/${encodeURIComponent(workspace.id)}/policy`,
        {
          credentials: 'include',
          headers: { 'content-type': 'application/json', ...cactosSessionHeaders() },
        },
      );
      if (!response.ok) continue;
      const { policy } = (await response.json()) as { policy: Record<string, unknown> };
      await invoke('org_policy_cache', { remoteOrgId: workspace.id, policy });
    } catch {
      // Sem rede, vale a última política em cache (ou o padrão seguro, se nunca houve).
    }
  }
}

export type NotificationPref = { event: string; enabled: boolean };
export const NOTIFICATION_LABELS: Record<string, string> = {
  run_completed: 'Execução ou fluxo concluído',
  agent_error: 'Erro em agente ou fluxo',
  approval_needed: 'Aprovação necessária',
  task_blocked: 'Tarefa bloqueada por conflito',
  run_cancelled: 'Execução cancelada',
};
export const notifications = {
  prefs: (tenantId: string) => invoke<NotificationPref[]>('notification_prefs_get', { tenantId }),
  set: (tenantId: string, event: string, enabled: boolean) =>
    invoke<void>('notification_pref_set', { tenantId, event, enabled }),
  sendTest: () => invoke<void>('notification_send_test'),
};
