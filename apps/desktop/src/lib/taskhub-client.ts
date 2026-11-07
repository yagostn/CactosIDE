import type { TaskProvider } from '@cactos-ide/shared-types';
import { open as openExternal } from '@tauri-apps/plugin-shell';
import { cactosApiUrl, cactosAuthConfigured, cactosSessionHeaders } from './auth-client';

export type TaskHubProviderInfo = {
  provider: TaskProvider;
  configured: boolean;
  label: string;
  writeAuthorizationAvailable?: boolean;
};
export type TaskHubConnection = {
  id: string;
  provider: TaskProvider;
  label: string;
  accountName?: string | null;
  externalAccountId: string | null;
  scopes: string[];
  status: string;
  tokenExpiresAt: string | null;
  lastSyncAt: string | null;
  error: string | null;
};
export type RemoteTaskHubTask = {
  provider: TaskProvider;
  connectionId: string;
  externalId: string;
  externalUrl: string | null;
  containerId: string | null;
  title: string;
  description: string | null;
  listName?: string | null;
  labels?: string[];
  checklists?: Array<{
    name: string;
    items: Array<{ name: string; complete: boolean }>;
    completedCount: number;
    itemCount: number;
  }>;
  status: 'open' | 'in_progress' | 'blocked' | 'done' | 'closed' | 'unknown';
  priority: string | null;
  assignees: string[];
  dueAt: string | null;
  updatedAt: string;
  capabilities: string[];
};
export type TaskHubContainer = {
  id: string;
  provider: TaskProvider;
  externalId: string;
  type: string;
  title: string;
  externalUrl: string | null;
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!cactosAuthConfigured)
    throw new Error(
      'Configure VITE_CACTOS_API_URL e entre na conta Cactos para usar integrações externas.',
    );
  const response = await fetch(`${cactosApiUrl}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      ...cactosSessionHeaders(),
      ...(options.headers ?? {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message ?? 'Não foi possível comunicar com o Task Hub.');
  return body as T;
}

export async function listTaskHubProviders(): Promise<TaskHubProviderInfo[]> {
  return (await request<{ providers: TaskHubProviderInfo[] }>('/api/taskhub/providers')).providers;
}
export async function listTaskHubConnections(): Promise<TaskHubConnection[]> {
  return (await request<{ connections: TaskHubConnection[] }>('/api/taskhub/connections'))
    .connections;
}

export async function connectTaskHubProvider(
  provider: 'github' | 'trello' | 'notion' | 'linear' | 'jira',
  options: { writeAccess?: boolean; connectionId?: string } = {},
): Promise<TaskHubFlow> {
  const result = await request<{ authorizationUrl: string; flowId: string; expiresAt: string }>('/api/taskhub/oauth/start', {
    method: 'POST',
    body: JSON.stringify({ provider, ...options }),
  });
  if ('__TAURI_INTERNALS__' in window) await openExternal(result.authorizationUrl);
  else window.open(result.authorizationUrl, '_blank', 'noopener,noreferrer');
  return { flowId: result.flowId, provider, status: 'pending', error: null, expiresAt: result.expiresAt };
}

export type TaskHubFlow = {
  flowId: string;
  provider: string;
  /** `connected` só depois que o backend trocou o código e validou a conta. */
  status: 'pending' | 'connected' | 'failed' | 'cancelled' | 'expired';
  error: string | null;
  expiresAt: string;
};

export function getTaskHubFlow(flowId: string): Promise<TaskHubFlow> {
  return request<TaskHubFlow>(`/api/taskhub/oauth/flows/${encodeURIComponent(flowId)}`);
}

export async function waitForTaskHubFlow(
  flowId: string,
  options: { pollMs?: number; timeoutMs?: number } = {},
): Promise<TaskHubFlow> {
  const pollMs = options.pollMs ?? 1500;
  const deadline = Date.now() + (options.timeoutMs ?? 10 * 60_000);
  while (Date.now() < deadline) {
    const flow = await getTaskHubFlow(flowId);
    if (flow.status !== 'pending') return flow;
    await new Promise((resolve) => window.setTimeout(resolve, pollMs));
  }
  return {
    flowId,
    provider: 'unknown',
    status: 'expired',
    error: 'expired',
    expiresAt: new Date().toISOString(),
  };
}

export function cancelTaskHubFlow(flowId: string): Promise<TaskHubFlow> {
  return request<TaskHubFlow>(`/api/taskhub/oauth/flows/${encodeURIComponent(flowId)}`, { method: 'DELETE' });
}

export async function listJiraTransitions(input: {
  connectionId: string;
  containerId: string;
  issueId: string;
}): Promise<Array<{ id: string; name: string; to: string | null }>> {
  const params = new URLSearchParams(input);
  return (
    await request<{ transitions: Array<{ id: string; name: string; to: string | null }> }>(
      `/api/taskhub/jira/transitions?${params.toString()}`,
    )
  ).transitions;
}

export async function syncRemoteTaskHub(
  provider: 'github' | 'trello' | 'notion' | 'linear' | 'jira',
  connectionId: string,
  containerId?: string | null,
): Promise<{
  tasks: RemoteTaskHubTask[];
  containers: TaskHubContainer[];
  syncedAt: string;
  selectionStep?: 'site' | 'project' | 'tasks';
  warnings?: Array<{ code: string; message: string }>;
}> {
  const params = new URLSearchParams({ connectionId });
  if (containerId) params.set('containerId', containerId);
  return request(`/api/taskhub/sync/${provider}?${params.toString()}`);
}

export async function taskHubAction(input: {
  provider: 'github' | 'trello' | 'notion' | 'jira';
  connectionId: string;
  externalId: string;
  externalUrl?: string | null;
  containerId?: string | null;
  action: 'comment' | 'status';
  value: string;
  propertyName?: string;
  propertyType?: 'status' | 'select';
  transitionId?: string;
}): Promise<{ status?: string }> {
  return request('/api/taskhub/action', { method: 'POST', body: JSON.stringify(input) });
}

export async function disconnectTaskHubConnection(connectionId: string): Promise<void> {
  await request(`/api/taskhub/connections/${encodeURIComponent(connectionId)}`, {
    method: 'DELETE',
  });
}
