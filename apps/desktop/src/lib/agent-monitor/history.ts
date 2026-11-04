import { readJson, writeJson } from '../safe-storage';
import type { AgentQuota } from '../../components/status-bar/status-model';

export const USAGE_HISTORY_KEY = 'cactos-ide.agent-usage-history.v1';
export const MONITOR_PREFS_KEY = 'cactos-ide.agent-monitor.v1';
const HISTORY_EVENT = 'cactos-agent-history';
const PREFS_EVENT = 'cactos-agent-monitor';

export type UsageSample = {
  at: number;
  windows: Array<{ label: string; usedPercent: number }>;
  source: string;
  scope: 'conta' | 'sessao-local';
  totalTokens: number | null;
};

export type UsageHistory = { version: 1; samples: Record<string, UsageSample[]> };
export type MonitorPrefs = { version: 1; retentionDays: 7 | 30; scanIntervalMs: number; external: Record<string, boolean> };

const MAX_SAMPLES = 400;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export const defaultMonitorPrefs = (): MonitorPrefs => ({ version: 1, retentionDays: 30, scanIntervalMs: 30_000, external: {} });

export function readMonitorPrefs(): MonitorPrefs {
  const raw = readJson<unknown>(MONITOR_PREFS_KEY, null);
  if (!isRecord(raw)) return defaultMonitorPrefs();
  const retentionDays = raw.retentionDays === 7 ? 7 : 30;
  const scanIntervalMs = raw.scanIntervalMs === 15_000 || raw.scanIntervalMs === 60_000 ? raw.scanIntervalMs : 30_000;
  const external: Record<string, boolean> = {};
  if (isRecord(raw.external)) {
    for (const [id, enabled] of Object.entries(raw.external)) {
      if (typeof enabled === 'boolean' && /^[a-z0-9-]{1,64}$/.test(id)) external[id] = enabled;
    }
  }
  return { version: 1, retentionDays, scanIntervalMs, external };
}

export function writeMonitorPrefs(prefs: MonitorPrefs): void {
  writeJson(MONITOR_PREFS_KEY, prefs);
  window.dispatchEvent(new Event(PREFS_EVENT));
}

export const externalMonitoringEnabled = (prefs: MonitorPrefs, agentId: string): boolean => prefs.external[agentId] !== false;

export function readUsageHistory(): UsageHistory {
  const raw = readJson<unknown>(USAGE_HISTORY_KEY, null);
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.samples)) return { version: 1, samples: {} };
  const samples: Record<string, UsageSample[]> = {};
  for (const [id, list] of Object.entries(raw.samples)) {
    if (!Array.isArray(list)) continue;
    const clean = list.filter(isSample).slice(-MAX_SAMPLES);
    if (clean.length) samples[id] = clean;
  }
  return { version: 1, samples };
}

function isSample(value: unknown): value is UsageSample {
  if (!isRecord(value) || typeof value.at !== 'number' || typeof value.source !== 'string' || !value.source.trim()) return false;
  if (value.scope !== 'conta' && value.scope !== 'sessao-local') return false;
  if (!Array.isArray(value.windows) || value.windows.length === 0) return false;
  return value.windows.every((window) => isRecord(window) && typeof window.label === 'string' && typeof window.usedPercent === 'number' && Number.isFinite(window.usedPercent));
}

/** Janelas de limite publicadas pelo provedor são da conta. Tokens de arquivo local ficam em `totalTokens`. */
export function quotaScope(source: string): UsageSample['scope'] {
  const text = source.toLowerCase();
  if (text.includes('arquivo de sessão') && !text.includes('rate_limits') && !text.includes('conta')) return 'sessao-local';
  return 'conta';
}

/** Grava só quando a leitura muda. Não preenche buracos entre amostras. */
export function recordUsageSample(history: UsageHistory, agentId: string, quota: AgentQuota, now = Date.now(), retentionDays = 30): UsageHistory {
  if (!quota.windows.length || !quota.source.trim()) return history;
  const sample: UsageSample = {
    at: now,
    windows: quota.windows.map((window) => ({ label: window.label, usedPercent: window.usedPercent })),
    source: quota.source,
    scope: quotaScope(quota.source),
    totalTokens: quota.meters?.scope === 'sessao-local' ? quota.meters.totalTokens : null,
  };
  const previous = history.samples[agentId] ?? [];
  const last = previous[previous.length - 1];
  if (last && last.source === sample.source && last.totalTokens === sample.totalTokens && JSON.stringify(last.windows) === JSON.stringify(sample.windows)) return history;
  const cutoff = now - retentionDays * 86_400_000;
  const samples = [...previous, sample].filter((item) => item.at >= cutoff).slice(-MAX_SAMPLES);
  return { version: 1, samples: { ...history.samples, [agentId]: samples } };
}

export function persistUsageSample(agentId: string, quota: AgentQuota, now = Date.now()): void {
  const prefs = readMonitorPrefs();
  const current = readUsageHistory();
  const next = recordUsageSample(current, agentId, quota, now, prefs.retentionDays);
  if (next === current) return;
  writeJson(USAGE_HISTORY_KEY, next);
  window.dispatchEvent(new Event(HISTORY_EVENT));
}

export function samplesInRange(samples: UsageSample[] | undefined, from: number, to: number): UsageSample[] {
  return (samples ?? []).filter((sample) => sample.at >= from && sample.at <= to);
}

export function subscribeMonitor(callback: () => void): () => void {
  const onPrefs = () => callback();
  window.addEventListener(PREFS_EVENT, onPrefs);
  window.addEventListener(HISTORY_EVENT, onPrefs);
  window.addEventListener('storage', onPrefs);
  return () => {
    window.removeEventListener(PREFS_EVENT, onPrefs);
    window.removeEventListener(HISTORY_EVENT, onPrefs);
    window.removeEventListener('storage', onPrefs);
  };
}
