import { invoke } from '@tauri-apps/api/core';
import type { EnvironmentItem } from '@cactos-ide/shared-types';
import { configureEnvironmentItem, detectEnvironment, isTauriRuntime, setEnvironmentItemStatus, type EnvironmentSnapshot } from '../lib/runtime';
import { readAgentSettings, updateAgent, updateHost, writeAgentSettings } from '../lib/agent-settings';
import { listTaskHubConnections, listTaskHubProviders, type TaskHubConnection, type TaskHubProviderInfo } from '../lib/taskhub-client';

/** Camada de serviços do assistente: toda chamada Tauri/API passa por aqui, a UI só consome. */

export type SetupGitStatus = {
  gitInstalled: boolean;
  gitVersion: string | null;
  userName: string | null;
  userEmail: string | null;
  ghInstalled: boolean;
  ghAuthenticated: boolean;
};

export type AgentView = {
  id: string;
  name: string;
  path: string | null;
  version: string | null;
  /** Detectado no PATH ou configurado manualmente. */
  detected: boolean;
  /** `active` = habilitado pelo usuário; `ignored` = desabilitado; `detected` = ainda sem escolha. */
  status: EnvironmentItem['status'];
  compatibility: string;
};

export const AGENT_DOCS: Record<string, string> = {
  claude: 'https://docs.claude.com/en/docs/claude-code/overview',
  codex: 'https://github.com/openai/codex',
  gemini: 'https://github.com/google-gemini/gemini-cli',
};

export type EnvironmentSummary = {
  environmentKey: string;
  os: string;
  architecture: string;
  shell: string;
  agents: AgentView[];
  git: EnvironmentItem | null;
  gh: EnvironmentItem | null;
};

export function summarizeEnvironment(snapshot: EnvironmentSnapshot): EnvironmentSummary {
  const find = (id: string) => snapshot.items.find((item) => item.id === id) ?? null;
  const agents = snapshot.items.filter((item) => item.category === 'agent').map(toAgentView);
  return { environmentKey: snapshot.environmentKey, os: snapshot.os, architecture: snapshot.architecture, shell: snapshot.shell, agents, git: find('git'), gh: find('gh') };
}

export async function scanEnvironment(): Promise<EnvironmentSummary> {
  return summarizeEnvironment(await detectEnvironment(null));
}

/** Uma única ação sincroniza a escolha usada por Canvas/Chat/Terminal e o inventário do backend. */
export async function setAgentEnabled(environmentKey: string, id: string, enabled: boolean): Promise<void> {
  await setEnvironmentItemStatus(environmentKey, null, id, enabled ? 'active' : 'ignored');
  writeAgentSettings(updateHost(readAgentSettings(), environmentKey, (host) => updateAgent(host, id, { enabled })));
}

export async function addManualAgent(environmentKey: string, id: string, executablePath: string): Promise<void> {
  const path = executablePath.trim();
  if (!path) throw new Error('Informe o caminho do executável.');
  await configureEnvironmentItem(environmentKey, null, id, path);
}

export type AgentProbe = { agent: AgentView; elapsedMs: number; cached: boolean };

type RawProbe = { item: EnvironmentItem; elapsedMs: number; cached: boolean };

const toAgentView = (item: EnvironmentItem): AgentView => ({
  id: item.id,
  name: item.name,
  path: item.path,
  version: item.version,
  detected: Boolean(item.path || item.version),
  status: item.status,
  compatibility: item.compatibility,
});

/**
 * Detecta cada agente em paralelo (no máximo `limit` ao mesmo tempo) e entrega cada resultado assim que chega.
 * `signal` cancela chamadas obsoletas: respostas de uma varredura cancelada nunca chegam à interface.
 * Nada é executado além de `--version` do executável encontrado; nenhum agente é iniciado.
 */
export async function detectAgentsProgressively(
  ids: readonly string[],
  onResult: (probe: AgentProbe) => void,
  options: { refresh?: boolean; signal?: AbortSignal; limit?: number; detect?: (id: string, refresh: boolean) => Promise<RawProbe> } = {},
): Promise<{ firstMs: number | null; totalMs: number }> {
  const { refresh = false, signal, limit = 4 } = options;
  const detect = options.detect ?? ((id: string, force: boolean) => invoke<RawProbe>('detect_agent_cli', { agentId: id, refresh: force }));
  const started = performance.now();
  let firstMs: number | null = null;
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      if (signal?.aborted) return;
      try {
        const raw = await detect(id, refresh);
        if (signal?.aborted) return;
        firstMs ??= Math.round(performance.now() - started);
        onResult({ agent: toAgentView(raw.item), elapsedMs: raw.elapsedMs, cached: raw.cached });
      } catch {
        if (signal?.aborted) return;
        onResult({ agent: { id, name: id, path: null, version: null, detected: false, status: 'detected', compatibility: 'detection-error' }, elapsedMs: 0, cached: false });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
  return { firstMs, totalMs: Math.round(performance.now() - started) };
}

export const LOCAL_ENVIRONMENT_KEY = 'local';

export async function readGitSetup(): Promise<SetupGitStatus> {
  if (!isTauriRuntime) return { gitInstalled: false, gitVersion: null, userName: null, userEmail: null, ghInstalled: false, ghAuthenticated: false };
  return invoke<SetupGitStatus>('setup_git_status');
}

/** Só após o usuário escolher "Usar configuração existente". */
export async function readGithubLogin(): Promise<string | null> {
  if (!isTauriRuntime) return null;
  return invoke<string | null>('setup_github_login');
}

export const SETUP_PROVIDERS = [
  { id: 'github', label: 'GitHub Issues e Projects' },
  { id: 'trello', label: 'Trello' },
  { id: 'notion', label: 'Notion' },
  { id: 'linear', label: 'Linear' },
  { id: 'jira', label: 'Jira' },
] as const;
export type SetupProviderId = (typeof SETUP_PROVIDERS)[number]['id'];

export type ProviderState = 'connected' | 'available' | 'needs-auth' | 'unsupported';

export function providerState(id: string, session: boolean, providers: TaskHubProviderInfo[] | null, connections: TaskHubConnection[] | null): ProviderState {
  if (!session || !providers) return 'needs-auth';
  if (connections?.some((connection) => connection.provider === id && connection.status !== 'revoked' && !connection.error)) return 'connected';
  const info = providers.find((provider) => provider.provider === id);
  if (!info || !info.configured) return 'unsupported';
  return 'available';
}

/** Com sessão Cactos consulta a API; sem sessão devolve null (a UI explica que depende do login). */
export async function loadTaskHub(session: boolean): Promise<{ providers: TaskHubProviderInfo[]; connections: TaskHubConnection[] } | null> {
  if (!session) return null;
  const [providers, connections] = await Promise.all([listTaskHubProviders(), listTaskHubConnections()]);
  return { providers, connections };
}
