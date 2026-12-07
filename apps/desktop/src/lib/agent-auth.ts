import { useCallback, useEffect, useRef, useState } from 'react';
import { AGENT_CATALOG } from './agent-catalog';
import { checkAgentAuth, isTauriRuntime, type AgentAuthState } from './runtime';

export type AgentAuthView = AgentAuthState | 'checking' | undefined;

const TTL_MS = 60_000;
const cache = new Map<string, { state: AgentAuthState; at: number }>();
const inflight = new Map<string, Promise<AgentAuthState>>();

/** Limpa o cache de estados (usado ao trocar de host e nos testes). */
export const clearAgentAuthCache = () => { cache.clear(); inflight.clear(); };

// Sem comando de status, mas o backend reconhece o login por outro sinal (registro local ou lista de modelos).
const CHECKED_OTHERWISE = ['copilot', 'grok', 'antigravity'];

/** Agentes cujo login o backend consegue conferir (lista fechada). */
export const hasAuthStatusCommand = (agentId: string) => CHECKED_OTHERWISE.includes(agentId) || AGENT_CATALOG.some((agent) => agent.id === agentId && agent.statusArgs);

async function resolveAuth(agentId: string, force: boolean): Promise<AgentAuthState> {
  const hit = cache.get(agentId);
  // Só o login confirmado fica em cache: "sem login" é reconsultado, pois o usuário pode ter acabado de entrar.
  if (!force && hit?.state === 'authenticated' && Date.now() - hit.at < TTL_MS) return hit.state;
  const pending = inflight.get(agentId);
  if (pending) return pending;
  const promise = Promise.resolve()
    .then(() => checkAgentAuth(agentId))
    .catch((): AgentAuthState => 'not-confirmed')
    .then((result) => { const state = result ?? 'not-confirmed'; cache.set(agentId, { state, at: Date.now() }); return state; })
    .finally(() => inflight.delete(agentId));
  inflight.set(agentId, promise);
  return promise;
}

/** Estado de login (via comando oficial de status, somente leitura) dos agentes dados. Verifica ao montar e sob demanda. */
export function useAgentAuth(agentIds: readonly string[], enabled = true) {
  const [auth, setAuth] = useState<Record<string, AgentAuthView>>({});
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const key = agentIds.join('|');

  const verify = useCallback(async (id: string, force = true) => {
    if (!isTauriRuntime || !hasAuthStatusCommand(id)) return;
    setAuth((previous) => ({ ...previous, [id]: 'checking' }));
    const state = await resolveAuth(id, force);
    if (mounted.current) setAuth((previous) => ({ ...previous, [id]: state }));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    for (const id of key ? key.split('|') : []) void verify(id, false);
  }, [key, enabled, verify]);

  return { auth, verify, verifyAll: () => agentIds.forEach((id) => void verify(id, true)) };
}

/** Texto curto do estado de login para listas. */
export function authLabel(agentId: string, view: AgentAuthView): { text: string; tone: 'ok' | 'warn' | 'muted' } {
  if (view === 'checking') return { text: 'Verificando login…', tone: 'muted' };
  if (view === 'authenticated') return { text: 'Logado', tone: 'ok' };
  if (view === 'not-confirmed') return { text: 'Sem login', tone: 'warn' };
  return hasAuthStatusCommand(agentId) ? { text: 'Login não verificado', tone: 'muted' } : { text: 'Login não verificável', tone: 'muted' };
}
