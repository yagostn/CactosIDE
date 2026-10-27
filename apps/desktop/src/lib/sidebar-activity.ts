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

export type AgentRow = { id: string; agentId: string; agentName: string; title: string; state: 'running' | 'waiting' | 'error' | 'done'; elapsed: string | null };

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
      agentId: session.agentId,
      agentName: agentDisplayName(session.agentId),
      title: sessionTitle(session),
      state,
      elapsed: formatDuration(state === 'done' && endedMs ? session.endedAt! : session.startedAt, now),
      startedMs,
    });
  }
  const order = { running: 0, waiting: 1, error: 2, done: 3 } as const;
  return rows.sort((a, b) => order[a.state] - order[b.state] || b.startedMs - a.startedMs).slice(0, MAX_ROWS).map((entry): AgentRow => ({ id: entry.id, agentId: entry.agentId, agentName: entry.agentName, title: entry.title, state: entry.state, elapsed: entry.elapsed }));
}
