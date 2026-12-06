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
export async function createLocalWorkspace(name: string): Promise<Tenant> {
  if (!isTauriRuntime) throw new Error('Espaços locais só estão disponíveis no app desktop.');
  return invoke<Tenant>('tenancy_create_local', { name });
}
export async function renameLocalWorkspace(tenantId: string, name: string): Promise<Tenant> {
  if (!isTauriRuntime) throw new Error('Espaços locais só podem ser editados no app desktop.');
  return invoke<Tenant>('tenancy_rename_local', { tenantId, name });
}
export async function deleteLocalWorkspace(tenantId: string): Promise<void> {
  if (!isTauriRuntime) throw new Error('Espaços locais só podem ser excluídos no app desktop.');
  await invoke('tenancy_delete_local', { tenantId });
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
  if (response.status === 404)
    throw new Error(
      'Este servidor ainda não oferece organizações. Espaços locais continuam disponíveis.',
    );
  if (!response.ok) throw new Error('Não foi possível carregar seus Workspaces.');
  return ((await response.json()) as { workspaces: RemoteWorkspace[] }).workspaces;
}

export async function createOrganization(name: string): Promise<{ id: string }> {
  const response = await fetch(`${cactosApiUrl}/api/orgs`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...cactosSessionHeaders() },
    body: JSON.stringify({ name }),
  });
  if (!response.ok) {
    if (response.status === 404)
      throw new Error(
        'Este servidor ainda não oferece organizações. Crie um espaço local ou atualize a API.',
      );
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? 'Não foi possível criar a organização.');
  }
  return ((await response.json()) as { organization: { id: string } }).organization;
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
export type NotificationEntry = {
  id: number;
  sourceKey: string;
  tenantId: string;
  projectPath: string;
  taskId: string | null;
  sessionId: string | null;
  agent: string | null;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string | null;
};
export const NOTIFICATION_LABELS: Record<string, string> = {
  agent_completed: 'Agente concluiu uma tarefa',
  terminal_ended: 'Sessão CLI encerrada',
  run_completed: 'Fluxo concluído',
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
  list: (tenantId: string) =>
    invoke<NotificationEntry[]>('notification_entries_list', { tenantId }),
  markRead: (id: number) => invoke<void>('notification_entry_mark_read', { id }),
};
