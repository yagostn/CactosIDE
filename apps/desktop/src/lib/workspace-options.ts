import { readJson, writeJson } from './safe-storage';

export const WORKSPACE_OPTIONS_KEY = 'cactos-ide.workspace-options.v1';

export type GroupBy = 'none' | 'status' | 'project';
export type SortBy = 'name' | 'agent-activity' | 'recent';
export type ProjectOrder = 'manual' | 'name' | 'recent';
export type CardLayout = 'compact' | 'detailed';
export type VisibleProperty = 'branch' | 'host' | 'agent' | 'duration' | 'avatar';

export type WorkspaceOptions = {
  /** null = todos. 'local' ou id de conexão SSH. */
  host: string | null;
  /** null = todos os projetos. */
  projectIds: string[] | null;
  groupBy: GroupBy;
  sortBy: SortBy;
  projectOrder: ProjectOrder;
  layout: CardLayout;
  properties: VisibleProperty[];
  hideDefaultBranch: boolean;
  hideDetachedHead: boolean;
};

export const ALL_PROPERTIES: VisibleProperty[] = ['avatar', 'branch', 'host', 'agent', 'duration'];

export const DEFAULT_WORKSPACE_OPTIONS: WorkspaceOptions = {
  host: null,
  projectIds: null,
  groupBy: 'project',
  sortBy: 'agent-activity',
  projectOrder: 'manual',
  layout: 'detailed',
  properties: ALL_PROPERTIES,
  hideDefaultBranch: false,
  hideDetachedHead: false,
};

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

export function normalizeWorkspaceOptions(raw: unknown): WorkspaceOptions {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const defaults = DEFAULT_WORKSPACE_OPTIONS;
  return {
    host: typeof value.host === 'string' ? value.host : null,
    projectIds: Array.isArray(value.projectIds)
      ? value.projectIds.filter((id): id is string => typeof id === 'string')
      : null,
    groupBy: oneOf(value.groupBy, ['none', 'status', 'project'], defaults.groupBy),
    sortBy: oneOf(value.sortBy, ['name', 'agent-activity', 'recent'], defaults.sortBy),
    projectOrder: oneOf(value.projectOrder, ['manual', 'name', 'recent'], defaults.projectOrder),
    layout: oneOf(value.layout, ['compact', 'detailed'], defaults.layout),
    properties: Array.isArray(value.properties)
      ? ALL_PROPERTIES.filter((property) => (value.properties as unknown[]).includes(property))
      : defaults.properties,
    hideDefaultBranch: value.hideDefaultBranch === true,
    hideDetachedHead: value.hideDetachedHead === true,
  };
}

export const loadWorkspaceOptions = (): WorkspaceOptions =>
  normalizeWorkspaceOptions(readJson<unknown>(WORKSPACE_OPTIONS_KEY, null));
export const saveWorkspaceOptions = (options: WorkspaceOptions) =>
  writeJson(WORKSPACE_OPTIONS_KEY, options);

export type AgentStatusKind = 'running' | 'waiting' | 'error' | 'idle' | 'none';

export function agentStatusKind(status: string | null | undefined): AgentStatusKind {
  if (!status) return 'none';
  if (status === 'running') return 'running';
  if (status === 'waiting' || status === 'awaiting' || status === 'pending' || status === 'paused' || status === 'waiting_approval' || status === 'awaiting_approval') return 'waiting';
  if (status === 'error' || status === 'failed') return 'error';
  if (status === 'exited' || status === 'cancelled' || status === 'ended' || status === 'stopped')
    return 'none';
  return 'idle';
}

const STATUS_RANK: Record<AgentStatusKind, number> = {
  running: 0,
  waiting: 1,
  error: 2,
  idle: 3,
  none: 4,
};
export const STATUS_LABEL: Record<AgentStatusKind, string> = {
  running: 'Executando',
  waiting: 'Aguardando',
  error: 'Com erro',
  idle: 'Ocioso',
  none: 'Sem agente ativo',
};

export type WorktreeItem = {
  key: string;
  projectId: string;
  path: string;
  branch: string | null;
  primary: boolean;
  detached: boolean;
  hostId: string; // 'local' ou id SSH
  status: AgentStatusKind;
  recentAt: number;
};

export function filterWorktrees(items: WorktreeItem[], options: WorkspaceOptions): WorktreeItem[] {
  return items.filter((item) => {
    if (options.host && item.hostId !== options.host) return false;
    if (options.projectIds && !options.projectIds.includes(item.projectId)) return false;
    if (options.hideDefaultBranch && item.primary) return false;
    if (options.hideDetachedHead && item.detached) return false;
    return true;
  });
}

export function sortWorktrees(items: WorktreeItem[], sortBy: SortBy): WorktreeItem[] {
  const label = (item: WorktreeItem) => item.branch ?? item.path;
  return [...items].sort((a, b) => {
    // O worktree primário sempre vem primeiro dentro do projeto.
    if (a.primary !== b.primary) return a.primary ? -1 : 1;
    if (sortBy === 'agent-activity' && STATUS_RANK[a.status] !== STATUS_RANK[b.status])
      return STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (sortBy === 'recent' && a.recentAt !== b.recentAt) return b.recentAt - a.recentAt;
    return label(a).localeCompare(label(b));
  });
}

export function groupWorktrees(
  items: WorktreeItem[],
  groupBy: GroupBy,
  projectName: (id: string) => string,
): Array<{ key: string; label: string | null; items: WorktreeItem[] }> {
  if (groupBy === 'none') return [{ key: 'all', label: null, items }];
  const groups = new Map<string, { key: string; label: string; items: WorktreeItem[] }>();
  for (const item of items) {
    const key = groupBy === 'status' ? item.status : item.projectId;
    const label = groupBy === 'status' ? STATUS_LABEL[item.status] : projectName(item.projectId);
    const group = groups.get(key) ?? { key, label, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const list = [...groups.values()];
  if (groupBy === 'status')
    list.sort((a, b) => STATUS_RANK[a.key as AgentStatusKind] - STATUS_RANK[b.key as AgentStatusKind]);
  return list;
}

export function activeFilterCount(options: WorkspaceOptions): number {
  return [
    options.host !== null,
    options.projectIds !== null,
    options.hideDefaultBranch,
    options.hideDetachedHead,
  ].filter(Boolean).length;
}

export function formatDuration(startedAt: string, now = Date.now()): string | null {
  const started = Date.parse(startedAt);
  if (!Number.isFinite(started)) return null;
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  if (seconds < 60) return 'agora';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
