import { useCallback, useEffect, useRef, useState } from 'react';
import { checkAgentAuth, isTauriRuntime, type AgentAuthState } from '../../lib/runtime';

export const AUTH_TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; state: AgentAuthState }>();
export const resetAuthCache = (): void => cache.clear();

/**
 * Verificação automática de login das CLIs instaladas que têm comando oficial de status (lista fechada no backend:
 * só o código de saída é lido, nunca tokens). Uma verificação por vez, resultado em cache por 5 min, cancelada ao desmontar.
 * Nada é ativado, autenticado ou alterado: é somente leitura do estado.
 */
export function useAgentAuth(ids: readonly string[], enabled: boolean): { auth: Record<string, AgentAuthState>; recheck: () => void } {
  const [auth, setAuth] = useState<Record<string, AgentAuthState>>(() => Object.fromEntries([...cache].map(([id, entry]) => [id, entry.state])));
  const [round, setRound] = useState(0);
  const key = [...ids].sort().join(',');
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  useEffect(() => {
    if (!enabled || !isTauriRuntime || !key) return;
    let cancelled = false;
    void (async () => {
      for (const id of key.split(',')) {
        if (cancelled) return;
        const hit = cache.get(id);
        if (hit && Date.now() - hit.at < AUTH_TTL_MS) {
          setAuth((current) => (current[id] === hit.state ? current : { ...current, [id]: hit.state }));
          continue;
        }
        try {
          const state = await checkAgentAuth(id);
          cache.set(id, { at: Date.now(), state });
          if (!cancelled && live.current) setAuth((current) => ({ ...current, [id]: state }));
        } catch {
          // Falha ao consultar não vira "autenticação necessária": o estado simplesmente continua desconhecido.
        }
      }
    })();
    return () => { cancelled = true; };
  }, [key, enabled, round]);

  const recheck = useCallback(() => { cache.clear(); setRound((value) => value + 1); }, []);
  return { auth, recheck };
}
