import { useCallback, useEffect, useRef, useState } from 'react';
import { AGENT_CATALOG } from '../../lib/agent-catalog';
import { detectRemoteAgents, isTauriRuntime, runtimeErrorMessage } from '../../lib/runtime';
import { detectAgentsProgressively } from '../../startup/setup-service';

export type HostAgentState = {
  state: 'checking' | 'installed' | 'missing' | 'error' | 'unsupported-remote';
  path: string | null;
  version: string | null;
  message?: string;
};
const checking = (): Record<string, HostAgentState> => Object.fromEntries(AGENT_CATALOG.map((agent) => [agent.id, { state: 'checking' as const, path: null, version: null }]));

/** Detecção por host. Local: paralela, com cache do backend. SSH: só os agentes que a detecção remota conhece. */
export function useHostAgents(hostId: string) {
  const [agents, setAgents] = useState<Record<string, HostAgentState>>(checking);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const controller = useRef<AbortController | null>(null);

  const detect = useCallback(async (refresh: boolean) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setError('');
    setLoading(true);
    setAgents(checking());
    if (!isTauriRuntime) {
      setAgents(Object.fromEntries(AGENT_CATALOG.map((agent) => [agent.id, { state: 'missing' as const, path: null, version: null }])));
      setLoading(false);
      return;
    }
    try {
      if (hostId === 'local') {
        await detectAgentsProgressively(AGENT_CATALOG.map((agent) => agent.id), ({ agent }) => {
          setAgents((previous) => ({ ...previous, [agent.id]: agent.detected ? { state: 'installed', path: agent.path, version: agent.version } : agent.compatibility === 'timeout' || agent.compatibility === 'detection-error' ? { state: 'error', path: null, version: null, message: agent.compatibility === 'timeout' ? 'A verificação de versão expirou.' : 'A detecção falhou.' } : { state: 'missing', path: null, version: null } }));
        }, { refresh, signal: current.signal });
      } else {
        const remote = await detectRemoteAgents(`ssh://${hostId}/`);
        if (current.signal.aborted) return;
        setAgents(Object.fromEntries(AGENT_CATALOG.map((agent) => {
          const found = remote.find((item) => item.id === agent.id);
          if (!found) return [agent.id, { state: 'unsupported-remote' as const, path: null, version: null }];
          return [agent.id, found.installed ? { state: 'installed' as const, path: found.executable, version: found.version } : { state: 'missing' as const, path: null, version: null }];
        })));
      }
    } catch (caught) {
      if (!current.signal.aborted) setError(runtimeErrorMessage(caught, 'Não foi possível detectar os agentes neste host.'));
      setAgents((previous) => Object.fromEntries(Object.entries(previous).map(([id, value]) => [id, value.state === 'checking' ? { ...value, state: 'error' as const } : value])));
    } finally {
      if (!current.signal.aborted) setLoading(false);
    }
  }, [hostId]);

  useEffect(() => {
    void detect(false);
    return () => controller.current?.abort();
  }, [detect]);

  return { agents, error, loading, refresh: () => void detect(true) };
}
