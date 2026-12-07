import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { AgentSessionRecord, Project } from '@cactos-ide/shared-types';
import { detectAgents, detectRemoteAgents, isTauriRuntime } from '../../lib/runtime';
import { agentStatusKind } from '../../lib/workspace-options';
import { fetchAgentQuota, toAgentStatus, USAGE_AGENTS, USAGE_POLL_MS, type AgentStatus } from './status-model';

const EXTRA_NAMES: Record<string, string> = { antigravity: 'Antigravity' };

/** Detecta (com cache) um agente sem adaptador de chat; só aparece se o executável existir neste computador. */
async function detectExtraAgent(id: string): Promise<AgentStatus | null> {
  try {
    const probe = await invoke<{ item: { path: string | null; version: string | null } }>('detect_agent_cli', { agentId: id, refresh: false });
    if (!probe.item.path) return null;
    const name = EXTRA_NAMES[id] ?? id;
    let quotaNote: string | null = null;
    const quota = await fetchAgentQuota({ id } as never).catch((caught: unknown) => { quotaNote = caught instanceof Error ? caught.message : null; return null; });
    return { id, provider: id, name, shortName: name, installed: true, version: probe.item.version, runningSessions: 0, quota, quotaNote };
  } catch {
    return null;
  }
}

/** Agentes detectados no host do projeto, sessões ativas e (quando houver integração) cota verificada. */
export function useAgentStatuses(project: Project | null, sessions: AgentSessionRecord[]) {
  const [statuses, setStatuses] = useState<AgentStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const statusesRef = useRef<AgentStatus[]>([]);
  statusesRef.current = statuses;

  const refresh = useCallback(async () => {
    if (!isTauriRuntime) return;
    setLoading(true);
    try {
      const remote = project?.path.startsWith('ssh://');
      const adapters = remote && project ? await detectRemoteAgents(project.path) : await detectAgents(project?.path ?? null);
      const next: AgentStatus[] = await Promise.all(
        adapters.map(async (adapter) => {
          const running = sessionsRef.current.filter((session) => session.agentId === adapter.id && agentStatusKind(session.status) === 'running').length;
          let note: string | null = null;
          const quota = adapter.installed ? await fetchAgentQuota(adapter).catch((caught: unknown) => { note = caught instanceof Error ? caught.message : null; return null; }) : null;
          return { ...toAgentStatus(adapter, running, quota), quotaNote: note };
        }),
      );
      // Agentes só detectados (sem adaptador de chat), como o Antigravity, também entram na barra.
      const extra = remote ? null : await detectExtraAgent('antigravity');
      if (extra) next.push(extra);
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

  // O uso muda enquanto o agente trabalha: relê só os limites (o cache limita as consultas de rede).
  useEffect(() => {
    if (!isTauriRuntime) return;
    const timer = window.setInterval(async () => {
      if (document.visibilityState === 'hidden') return;
      const current = statusesRef.current.filter((status) => status.installed && USAGE_AGENTS.includes(status.id));
      const results = await Promise.all(current.map(async (status) => {
        try { return [status.id, await fetchAgentQuota({ id: status.id } as never), null] as const; }
        catch (caught) { return [status.id, null, caught instanceof Error ? caught.message : null] as const; }
      }));
      if (!current.length) return;
      setCheckedAt(Date.now());
      setStatuses((previous) => previous.map((status) => { const hit = results.find(([id]) => id === status.id); return hit ? { ...status, quota: hit[1], quotaNote: hit[2] } : status; }));
    }, USAGE_POLL_MS);
    return () => window.clearInterval(timer);
  }, []);

  // Sessões ativas mudam com frequência; atualiza apenas a contagem sem reexecutar a detecção.
  useEffect(() => {
    setStatuses((current) =>
      current.map((status) => ({ ...status, runningSessions: sessions.filter((session) => session.agentId === status.id && agentStatusKind(session.status) === 'running').length })),
    );
  }, [sessions]);

  return { statuses, loading, error, checkedAt, refresh };
}
