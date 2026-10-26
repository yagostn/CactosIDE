import type { AgentAdapterInfo } from '@cactos-ide/shared-types';

/** Dados de cota/uso fornecidos por uma integração autorizada. Nenhuma é inferida pela Cactos. */
export type AgentQuota = {
  usedPercent: number;
  /** Quando a cota volta a zerar (ISO 8601). */
  resetsAt: string | null;
  /** De onde veio o dado (ex.: "API do provedor", "CLI claude /usage"). */
  source: string;
  fetchedAt: string;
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

/**
 * Texto da cota para a barra. Só exibe números quando há `quota` verificada; caso contrário
 * informa claramente que o dado não está disponível (nunca estima).
 */
export function describeQuota(status: Pick<AgentStatus, 'name' | 'quota'>, now = Date.now()): QuotaView {
  const { quota } = status;
  if (!quota) {
    return {
      available: false,
      label: 'Indisponível',
      tone: 'muted',
      tooltip: `${status.name}: nenhuma API ou CLI autorizada fornece uso/cota à Cactos. A IDE não estima esse valor.`,
    };
  }
  const used = Math.min(100, Math.max(0, Math.round(quota.usedPercent)));
  const remaining = 100 - used;
  const reset = quota.resetsAt ? formatReset(quota.resetsAt, now) : null;
  return {
    available: true,
    label: `${remaining}%${reset ? ` · ${reset}` : ''}`,
    tone: remaining <= 10 ? 'danger' : remaining <= 30 ? 'warn' : 'ok',
    tooltip: `${status.name}: ${used}% usado, ${remaining}% restante${reset ? `, reinicia em ${reset}` : ''}. Fonte: ${quota.source}, atualizado ${new Date(quota.fetchedAt).toLocaleTimeString('pt-BR')}.`,
  };
}

export function formatReset(resetsAt: string, now = Date.now()): string | null {
  const target = Date.parse(resetsAt);
  if (!Number.isFinite(target)) return null;
  const minutes = Math.max(0, Math.round((target - now) / 60_000));
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h${minutes % 60 ? `${String(minutes % 60).padStart(2, '0')}` : ''}`;
  return `${Math.floor(hours / 24)}d`;
}

/**
 * Ponto único para integrações de cota. Hoje nenhum CLI suportado expõe uso/cota de forma
 * não interativa e autorizada, então retorna null; uma integração futura plugaria aqui.
 */
export async function fetchAgentQuota(adapter: AgentAdapterInfo): Promise<AgentQuota | null> {
  void adapter;
  return null;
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
