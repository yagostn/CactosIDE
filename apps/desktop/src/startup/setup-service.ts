import { invoke } from '@tauri-apps/api/core';
import type { EnvironmentItem, SshConnection } from '@cactos-ide/shared-types';
import { configureEnvironmentItem, detectEnvironment, isTauriRuntime, listSshConnections, setEnvironmentItemStatus, type EnvironmentSnapshot } from '../lib/runtime';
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
  const agents = snapshot.items
    .filter((item) => item.category === 'agent')
    .map<AgentView>((item) => ({
      id: item.id,
      name: item.name,
      path: item.path,
      version: item.version,
      detected: Boolean(item.path || item.version),
      status: item.status,
      compatibility: item.compatibility,
    }));
  return { environmentKey: snapshot.environmentKey, os: snapshot.os, architecture: snapshot.architecture, shell: snapshot.shell, agents, git: find('git'), gh: find('gh') };
}

export async function scanEnvironment(): Promise<EnvironmentSummary> {
  return summarizeEnvironment(await detectEnvironment(null));
}

/** Habilitar/desabilitar grava no backend de ambiente já existente (não cria um segundo estado). */
export async function setAgentEnabled(environmentKey: string, id: string, enabled: boolean): Promise<void> {
  await setEnvironmentItemStatus(environmentKey, null, id, enabled ? 'active' : 'ignored');
}

export async function addManualAgent(environmentKey: string, id: string, executablePath: string): Promise<void> {
  const path = executablePath.trim();
  if (!path) throw new Error('Informe o caminho do executável.');
  await configureEnvironmentItem(environmentKey, null, id, path);
}

export async function readGitSetup(): Promise<SetupGitStatus> {
  if (!isTauriRuntime) return { gitInstalled: false, gitVersion: null, userName: null, userEmail: null, ghInstalled: false, ghAuthenticated: false };
  return invoke<SetupGitStatus>('setup_git_status');
}

/** Só após o usuário escolher "Usar configuração existente". */
export async function readGithubLogin(): Promise<string | null> {
  if (!isTauriRuntime) return null;
  return invoke<string | null>('setup_github_login');
}

export async function readSshHosts(): Promise<SshConnection[]> {
  return isTauriRuntime ? listSshConnections() : [];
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
