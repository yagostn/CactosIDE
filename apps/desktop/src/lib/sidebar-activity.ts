import type { AgentSessionRecord } from '@cactos-ide/shared-types';
import { samePath, agentDisplayName } from './agent-meta';
import { sessionTitle } from './chat-history';
import { agentStatusKind, formatDuration } from './workspace-options';
import type { WorkspaceTab } from '../stores/workspace-tabs-store';

/** "Conectado": há terminal, chat ou canvas aberto para este projeto (ou worktree). Abrir já conta; não depende de agente. */
export function isConnected(tabs: WorkspaceTab[], projectId: string, worktreePath: string, primary: boolean): boolean {
  return tabs.some((tab) => {
    if (tab.projectId !== projectId) return false;
    if (tab.kind !== 'terminal' && tab.kind !== 'chat' && tab.kind !== 'canvas') return false;
    // Canvas é do projeto; terminal/chat apontam para um worktree via cwd (sem cwd = raiz do projeto).
    if (tab.kind === 'canvas' || !tab.cwd) return primary;
    return samePath(tab.cwd, worktreePath);
  });
}

export type WorktreeActivity = 'complete' | 'running' | 'attention' | 'error';

/** Pedido de confirmação prevalece sobre erro, e erro sobre execução; só conta como execução quando o agente está de fato respondendo. */
export function worktreeActivity(tabs: WorkspaceTab[], sessions: AgentSessionRecord[], projectId: string, projectPath: string, worktreePath: string): WorktreeActivity {
  const ownTabs = tabs.filter((tab) => tab.kind === 'terminal' && tab.projectId === projectId && samePath(tab.cwd ?? projectPath, worktreePath));
  const ownSessions = sessions.filter((session) => samePath(session.cwd, worktreePath));
  if (ownTabs.some((tab) => tab.attention) || ownSessions.some((session) => agentStatusKind(session.status) === 'waiting')) return 'attention';
  if (ownSessions.some((session) => agentStatusKind(session.status) === 'error')) return 'error';
  if (ownTabs.some((tab) => tab.busy && tab.live !== false) || ownSessions.some((session) => agentStatusKind(session.status) === 'running')) return 'running';
  return 'complete';
}

export type AgentRow = { id: string; source: 'chat' | 'cli' | 'terminal'; agentId: string | null; agentName: string; title: string; state: 'running' | 'waiting' | 'error' | 'done' | 'open'; elapsed: string | null };

const DONE_WINDOW_MS = 30 * 60_000;
const MAX_ROWS = 8;

/** Agentes em uso (executando/aguardando/erro) e os que terminaram há pouco, com título da 1ª pergunta e tempo. */
export function agentRows(sessions: AgentSessionRecord[], now = Date.now()): AgentRow[] {
  const rows: Array<AgentRow & { startedMs: number }> = [];
  for (const session of sessions) {
    const kind = agentStatusKind(session.status);
    const startedMs = Date.parse(session.startedAt) || 0;
    const endedMs = session.endedAt ? Date.parse(session.endedAt) || 0 : 0;
    let state: AgentRow['state'];
    if (kind === 'running' || kind === 'idle') state = kind === 'running' ? 'running' : 'done';
    else if (kind === 'waiting') state = 'waiting';
    else if (kind === 'error') state = 'error';
    else state = 'done';
    // Já encerrados só aparecem por 30 min, para o painel mostrar "o que está em uso" sem virar histórico.
    if (state === 'done' && now - (endedMs || startedMs) > DONE_WINDOW_MS) continue;
    rows.push({
      id: session.id,
      source: 'chat',
      agentId: session.agentId,
      agentName: agentDisplayName(session.agentId),
      title: sessionTitle(session),
      state,
      elapsed: formatDuration(state === 'done' && endedMs ? session.endedAt! : session.startedAt, now),
      startedMs,
    });
  }
  const order: Record<AgentRow['state'], number> = { running: 0, open: 0, waiting: 1, error: 2, done: 3 };
  return rows.sort((a, b) => order[a.state] - order[b.state] || b.startedMs - a.startedMs).slice(0, MAX_ROWS).map((entry): AgentRow => ({ id: entry.id, source: entry.source, agentId: entry.agentId, agentName: entry.agentName, title: entry.title, state: entry.state, elapsed: entry.elapsed }));
}

/** Terminais abertos no worktree; a mesma linha se torna CLI quando um agente é detectado. */
export function terminalRows(tabs: WorkspaceTab[], projectId: string, projectPath: string, worktreePath: string): AgentRow[] {
  return tabs
    .filter((tab) => tab.kind === 'terminal' && tab.projectId === projectId && samePath(tab.cwd ?? projectPath, worktreePath))
    .map((tab) => ({
      id: tab.id,
      source: tab.agentId ? 'cli' as const : 'terminal' as const,
      agentId: tab.agentId ?? null,
      agentName: tab.agentId ? agentDisplayName(tab.agentId) : 'Terminal',
      title: tab.title,
      state: tab.attention ? 'waiting' as const : tab.live === false ? 'done' as const : !tab.agentId ? 'open' as const : tab.busy ? 'running' as const : 'done' as const,
      elapsed: null,
    }));
}
