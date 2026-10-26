import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentSessionRecord, Project } from '@cactos-ide/shared-types';
import { detectAgents, detectRemoteAgents, isTauriRuntime } from '../../lib/runtime';
import { agentStatusKind } from '../../lib/workspace-options';
import { fetchAgentQuota, toAgentStatus, type AgentStatus } from './status-model';

/** Agentes detectados no host do projeto, sessões ativas e (quando houver integração) cota verificada. */
export function useAgentStatuses(project: Project | null, sessions: AgentSessionRecord[]) {
  const [statuses, setStatuses] = useState<AgentStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  const refresh = useCallback(async () => {
    if (!isTauriRuntime) return;
    setLoading(true);
    try {
      const remote = project?.path.startsWith('ssh://');
      const adapters = remote && project ? await detectRemoteAgents(project.path) : await detectAgents(project?.path ?? null);
      const next = await Promise.all(
        adapters.map(async (adapter) => {
          const running = sessionsRef.current.filter((session) => session.agentId === adapter.id && agentStatusKind(session.status) === 'running').length;
          const quota = adapter.installed ? await fetchAgentQuota(adapter).catch(() => null) : null;
          return toAgentStatus(adapter, running, quota);
        }),
      );
      setStatuses(next);
      setError(null);
      setCheckedAt(Date.now());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível detectar os agentes.');
    } finally {
      setLoading(false);
    }
  }, [project]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Sessões ativas mudam com frequência; atualiza apenas a contagem sem reexecutar a detecção.
  useEffect(() => {
    setStatuses((current) =>
      current.map((status) => ({ ...status, runningSessions: sessions.filter((session) => session.agentId === status.id && agentStatusKind(session.status) === 'running').length })),
    );
  }, [sessions]);

  return { statuses, loading, error, checkedAt, refresh };
}
