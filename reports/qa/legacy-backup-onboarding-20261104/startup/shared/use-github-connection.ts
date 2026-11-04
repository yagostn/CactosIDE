import { useCallback, useEffect, useRef, useState } from 'react';
import { cancelTaskHubFlow, connectTaskHubProvider, disconnectTaskHubConnection, getTaskHubFlow, listTaskHubConnections, listTaskHubProviders } from '../../lib/taskhub-client';
import { runtimeErrorMessage } from '../../lib/runtime';

export type GithubState =
  | { kind: 'unknown' }
  /** O servidor não tem client id/secret/cofre: nada é simulado. */
  | { kind: 'unconfigured' }
  | { kind: 'disconnected' }
  | { kind: 'waiting'; flowId: string }
  | { kind: 'connected'; login: string; name: string | null; connectionId: string }
  /** Havia conexão, mas o token foi revogado/expirou (status ≠ connected ou com erro). */
  | { kind: 'revoked'; login: string; connectionId: string }
  | { kind: 'denied' | 'expired' | 'failed'; message: string };

const POLL_MS = 2000;
const MESSAGES = {
  denied: 'Você recusou a autorização no GitHub. Nada foi conectado.',
  expired: 'A autorização expirou. Tente novamente.',
  failed: 'O GitHub não confirmou a autorização. Tente novamente.',
} as const;

/**
 * Conexão real do GitHub: só vira "connected" quando o backend confirma (conta validada). Abrir o navegador
 * nunca marca conectado; recusa, expiração e falha têm estado próprio, e o polling é cancelado ao sair.
 */
export function useGithubConnection(enabled: boolean) {
  const [state, setState] = useState<GithubState>({ kind: 'unknown' });
  const poll = useRef<number | null>(null);
  const flow = useRef<string | null>(null);

  const stop = useCallback(() => {
    if (poll.current !== null) window.clearTimeout(poll.current);
    poll.current = null;
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) return setState({ kind: 'unknown' });
    try {
      const [providers, connections] = await Promise.all([listTaskHubProviders(), listTaskHubConnections()]);
      const github = connections.find((item) => item.provider === 'github');
      if (github && github.status === 'connected' && !github.error) return setState({ kind: 'connected', login: github.label, name: github.accountName ?? null, connectionId: github.id });
      if (github) return setState({ kind: 'revoked', login: github.label, connectionId: github.id });
      setState(providers.find((item) => item.provider === 'github')?.configured ? { kind: 'disconnected' } : { kind: 'unconfigured' });
    } catch (caught) {
      setState({ kind: 'failed', message: runtimeErrorMessage(caught, 'Não foi possível consultar o GitHub.') });
    }
  }, [enabled]);

  useEffect(() => {
    void refresh();
    return () => { stop(); flow.current = null; };
  }, [refresh, stop]);

  const watch = useCallback((flowId: string) => {
    flow.current = flowId;
    const tick = async () => {
      if (flow.current !== flowId) return;
      try {
        const result = await getTaskHubFlow(flowId);
        if (flow.current !== flowId) return;
        if (result.status === 'pending') {
          poll.current = window.setTimeout(() => void tick(), POLL_MS);
        } else if (result.status === 'connected') {
          flow.current = null;
          await refresh();
        } else {
          flow.current = null;
          const kind = result.status === 'cancelled' ? 'denied' : result.status === 'expired' ? 'expired' : 'failed';
          setState({ kind, message: MESSAGES[kind] });
        }
      } catch (caught) {
        if (flow.current !== flowId) return;
        flow.current = null;
        setState({ kind: 'failed', message: runtimeErrorMessage(caught, MESSAGES.failed) });
      }
    };
    poll.current = window.setTimeout(() => void tick(), POLL_MS);
  }, [refresh]);

  const connect = useCallback(async () => {
    stop();
    try {
      const started = await connectTaskHubProvider('github');
      setState({ kind: 'waiting', flowId: started.flowId });
      watch(started.flowId);
    } catch (caught) {
      const message = runtimeErrorMessage(caught, 'Não foi possível iniciar a autorização do GitHub.');
      setState(/ainda não está configurado|cofre do Task Hub/i.test(message) ? { kind: 'unconfigured' } : { kind: 'failed', message });
    }
  }, [stop, watch]);

  const cancel = useCallback(async () => {
    const id = flow.current;
    stop();
    flow.current = null;
    if (id) await cancelTaskHubFlow(id).catch(() => undefined);
    await refresh();
  }, [refresh, stop]);

  const disconnect = useCallback(async (connectionId: string) => {
    try {
      await disconnectTaskHubConnection(connectionId);
      setState({ kind: 'disconnected' });
    } catch (caught) {
      setState({ kind: 'failed', message: runtimeErrorMessage(caught, 'Não foi possível desconectar o GitHub.') });
    }
  }, []);

  return { state, connect, cancel, disconnect, refresh };
}
