import { useCallback, useEffect, useRef, useState } from 'react';
import { AGENT_CATALOG, isMainAgent as isMainAgentId } from '../../lib/agent-catalog';
import { hostSettings, isEnabled, resolveDefaultAgent, useAgentSettings } from '../../lib/agent-settings';
import { detectAgentsProgressively } from '../../startup/setup-service';
import { isTauriRuntime } from '../../lib/runtime';
import type { MenuAgent } from './agent-menu-model';
import { probeExecutable } from '../../lib/runtime';

const FRESH_MS = 5 * 60_000;
let cache: { at: number; agents: Record<string, MenuAgent> } | null = null;

const initial = (): Record<string, MenuAgent> =>
  cache?.agents ?? Object.fromEntries(AGENT_CATALOG.map((agent) => [agent.id, { id: agent.id, name: agent.name, availability: 'checking' as const, version: null, path: null }]));

/**
 * Agentes do menu "+". A detecção (por agente, em paralelo, com o cache do backend) só roda quando o menu abre e o
 * resultado do app tem mais de 5 min; reabrir o menu é instantâneo. Nada é executado além de `--version`.
 */
export function useAgentMenu(open: boolean) {
  const [agents, setAgents] = useState<Record<string, MenuAgent>>(initial);
  const settings = useAgentSettings();
  const host = hostSettings(settings, 'local');
  const [customFound, setCustomFound] = useState<Record<string, { path: string } | false>>({});
  const customKey = host.custom.map((agent) => `${agent.id}:${agent.path ?? agent.executable}`).join('|');
  // Agentes personalizados: só procurar o executável (nada é executado).
  useEffect(() => {
    if (!open || !isTauriRuntime) return;
    let cancelled = false;
    for (const agent of host.custom) {
      void probeExecutable(agent.path ?? agent.executable).then((probe) => !cancelled && setCustomFound((previous) => ({ ...previous, [agent.id]: probe.found && probe.executable && probe.path ? { path: probe.path } : false }))).catch(() => !cancelled && setCustomFound((previous) => ({ ...previous, [agent.id]: false })));
    }
    return () => { cancelled = true; };
  }, [open, customKey]);
  const controller = useRef<AbortController | null>(null);

  const detect = useCallback(async (refresh: boolean) => {
    if (!isTauriRuntime) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const next = { ...initial() };
    if (refresh) for (const id of Object.keys(next)) next[id] = { ...next[id], availability: 'checking' };
    setAgents(next);
    await detectAgentsProgressively(
      AGENT_CATALOG.map((agent) => agent.id),
      ({ agent }) => {
        const entry: MenuAgent = {
          id: agent.id,
          name: AGENT_CATALOG.find((item) => item.id === agent.id)?.name ?? agent.name,
          availability: agent.detected ? 'installed' : agent.compatibility === 'unavailable' ? 'missing' : 'error',
          version: agent.version,
          path: agent.path,
        };
        next[agent.id] = entry;
        setAgents((previous) => ({ ...previous, [agent.id]: entry }));
      },
      { refresh, signal: current.signal },
    ).catch(() => undefined);
    if (!current.signal.aborted) cache = { at: Date.now(), agents: { ...next } };
  }, []);

  useEffect(() => {
    if (!open) return;
    if (!cache || Date.now() - cache.at > FRESH_MS) void detect(false);
    else setAgents(cache.agents);
  }, [open, detect]);
  useEffect(() => () => controller.current?.abort(), []);

  const merged = AGENT_CATALOG.filter((agent) => agent.category !== 'personalizado').map((agent): MenuAgent => {
    const detected = agents[agent.id] ?? { id: agent.id, name: agent.name, availability: 'checking' as const, version: null, path: null };
    // Desativado em Configurações → Agentes: não aparece como disponível (e não inicia sessões novas).
    return detected.availability === 'installed' && !isEnabled(host, agent.id) ? { ...detected, availability: 'disabled' } : detected;
  });
  const installedIds = new Set(merged.filter((agent) => agent.availability === 'installed' || agent.availability === 'disabled').map((agent) => agent.id));
  return {
    defaultAgentId: resolveDefaultAgent(host, installedIds),
    // Agentes "secundários" só aparecem quando já estão instalados; os do catálogo padrão sempre.
    agents: merged.filter((agent) => isMainAgentId(agent.id) || agent.availability === 'installed' || agent.availability === 'disabled'),
    custom: host.custom
      .filter((agent) => isEnabled(host, agent.id) && customFound[agent.id])
      .map((agent): MenuAgent => ({ id: agent.id, name: agent.name, availability: 'installed', version: null, path: (customFound[agent.id] as { path: string }).path })),
    recheck: () => void detect(true),
  };
}

/** Só para testes. */
export const resetAgentMenuCache = () => { cache = null; };
