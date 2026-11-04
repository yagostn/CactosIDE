import { invoke } from '@tauri-apps/api/core';
import type { AgentAdapterInfo } from '@cactos-ide/shared-types';
import { isTauriRuntime } from '../../lib/runtime';
import { CONSENT_AGENTS, hasUsageConsent } from './usage-consent';

/** Uma janela de limite (ex.: 5 h, semanal). */
export type QuotaWindow = {
  /** "5h", "sem"... */
  label: string;
  usedPercent: number;
  /** Quando a janela zera (ISO 8601). */
  resetsAt: string | null;
};

/** Tokens lidos de um evento oficial. `sessao-local` não é a cota da conta. */
export type UsageMeters = {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  totalTokens: number | null;
  scope: string;
};

/** Dados de uso/limite informados por uma fonte real. Nenhuma é inferida pela Cactos. */
export type AgentQuota = {
  windows: QuotaWindow[];
  /** De onde veio o dado (ex.: "Sessões locais do Codex CLI"). */
  source: string;
  /** Quando a CLI registrou o dado (ISO 8601). */
  fetchedAt: string;
  meters?: UsageMeters | null;
};

export type AgentStatus = {
  id: string;
  provider: string;
  name: string;
  shortName: string;
  installed: boolean;
  version: string | null;
  runningSessions: number;
  quota: AgentQuota | null;
  /** Por que o uso não está disponível (ex.: login expirado). */
  quotaNote?: string | null;
};

export const SHORT_NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', cursor: 'Cursor', grok: 'Grok', opencode: 'OpenCode' };

export function toAgentStatus(adapter: AgentAdapterInfo, runningSessions: number, quota: AgentQuota | null = null): AgentStatus {
  return {
    id: adapter.id,
    provider: adapter.provider,
    name: adapter.displayName,
    shortName: SHORT_NAMES[adapter.id.toLowerCase()] ?? adapter.displayName.split(' ')[0],
    installed: adapter.installed,
    version: adapter.version,
    runningSessions,
    quota,
  };
}

export type QuotaView = { available: boolean; label: string; tone: 'ok' | 'warn' | 'danger' | 'muted'; tooltip: string };

const clampPercent = (value: number) => Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 0)));

/**
 * Texto de uso para a barra no formato "17% 17m · 9% 6d 9h" (percentual USADO e tempo até zerar cada janela).
 * Só exibe números quando há dado real; caso contrário informa que não está disponível (nunca estima).
 */
export function describeQuota(status: Pick<AgentStatus, 'name' | 'quota'>, now = Date.now()): QuotaView {
  const { quota } = status;
  if (!quota || quota.windows.length === 0) {
    return {
      available: false,
      label: 'Indisponível',
      tone: 'muted',
      tooltip: `${status.name}: nenhuma fonte autorizada fornece uso/limite à Cactos. A IDE não estima esse valor.`,
    };
  }
  const parts = quota.windows.map((window) => {
    const reset = window.resetsAt ? formatReset(window.resetsAt, now) : null;
    return { used: clampPercent(window.usedPercent), reset, label: window.label };
  });
  const worst = Math.max(...parts.map((part) => part.used));
  return {
    available: true,
    label: parts.map((part) => `${part.used}%${part.reset ? ` ${part.reset}` : ''}`).join(' · '),
    tone: worst >= 90 ? 'danger' : worst >= 70 ? 'warn' : 'ok',
    tooltip: `${status.name}: ${parts.map((part) => `janela ${part.label}: ${part.used}% usado${part.reset ? `, zera em ${part.reset}` : ''}`).join('; ')}. Fonte: ${quota.source}${quota.fetchedAt ? `, registrado ${new Date(quota.fetchedAt).toLocaleString('pt-BR')}` : ''}.`,
  };
}

/** "17m", "2h 30m", "6d 9h". */
export function formatReset(resetsAt: string, now = Date.now()): string | null {
  const target = Date.parse(resetsAt);
  if (!Number.isFinite(target)) return null;
  const minutes = Math.max(0, Math.round((target - now) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

type RawMeters = { inputTokens?: number | null; outputTokens?: number | null; cachedInputTokens?: number | null; totalTokens?: number | null; scope?: string };
type RawUsage = { agentId: string; windows: Array<{ label: string; usedPercent: number; resetsAt: number | null }>; source: string; observedAt: number | null; meters?: RawMeters | null };

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Uso real por agente. Hoje só o Codex tem fonte (sessões locais); os demais devolvem null. */
export async function fetchAgentQuota(adapter: AgentAdapterInfo, fetchUsage: (agentId: string) => Promise<RawUsage | null> = defaultFetchUsage): Promise<AgentQuota | null> {
  const raw = await fetchUsage(adapter.id);
  if (!raw || raw.windows.length === 0) return null;
  const meters = raw.meters;
  const normalized = meters
    ? {
        inputTokens: finiteOrNull(meters.inputTokens),
        outputTokens: finiteOrNull(meters.outputTokens),
        cachedInputTokens: finiteOrNull(meters.cachedInputTokens),
        totalTokens: finiteOrNull(meters.totalTokens),
        scope: meters.scope === 'sessao-local' ? 'sessao-local' : 'desconhecido',
      }
    : null;
  const hasMeter = normalized && (normalized.inputTokens !== null || normalized.outputTokens !== null || normalized.cachedInputTokens !== null || normalized.totalTokens !== null);
  return {
    windows: raw.windows.map((window) => ({ label: window.label, usedPercent: window.usedPercent, resetsAt: window.resetsAt ? new Date(window.resetsAt * 1000).toISOString() : null })),
    source: raw.source,
    fetchedAt: raw.observedAt ? new Date(raw.observedAt * 1000).toISOString() : '',
    meters: hasMeter ? normalized : null,
  };
}

async function defaultFetchUsage(agentId: string): Promise<RawUsage | null> {
  if (!isTauriRuntime) return null;
  // Agentes que exigem ler a credencial da CLI só são consultados com o consentimento dado na IDE.
  if (CONSENT_AGENTS.some((id) => id === agentId) && !hasUsageConsent(agentId)) return null;
  try {
    return await invoke<RawUsage | null>('agent_usage', { agentId, consent: hasUsageConsent(agentId) });
  } catch (caught) {
    throw new Error(typeof caught === 'string' ? caught : caught instanceof Error ? caught.message : 'Uso indisponível.');
  }
}

export type BarItem = { id: string; priority: number };

/** Itens que cabem na largura disponível, na ordem de prioridade informada. */
export function fitItems(widths: Array<{ id: string; width: number }>, available: number, gap: number, reserved: number): { visible: string[]; hidden: string[] } {
  const visible: string[] = [];
  let used = 0;
  let overflow = false;
  for (const item of widths) {
    const next = used + item.width + (visible.length ? gap : 0);
    if (!overflow && next <= available - (widths.length > visible.length + 1 ? reserved : 0)) {
      visible.push(item.id);
      used = next;
    } else overflow = true;
  }
  if (overflow) {
    // Recalcula garantindo espaço para o botão "Mais".
    visible.length = 0;
    used = 0;
    for (const item of widths) {
      const next = used + item.width + (visible.length ? gap : 0);
      if (next <= available - reserved) {
        visible.push(item.id);
        used = next;
      } else break;
    }
  }
  return { visible, hidden: widths.filter((item) => !visible.includes(item.id)).map((item) => item.id) };
}
