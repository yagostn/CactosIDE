import { useSyncExternalStore } from 'react';

const KEY = 'cactos-ide.usage-consent.v1';
export const USAGE_CONSENT_EVENT = 'cactos-usage-consent';
const EVENT = USAGE_CONSENT_EVENT;

/** Agentes cujo uso exige ler a credencial da CLI. O padrão é SEM consentimento. */
export const CONSENT_AGENTS = ['claude'] as const;
export type ConsentAgent = (typeof CONSENT_AGENTS)[number];
type Consent = Partial<Record<ConsentAgent, boolean>>;

export function readUsageConsent(): Consent {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    return Object.fromEntries(CONSENT_AGENTS.filter((id) => (parsed as Consent)[id] === true).map((id) => [id, true]));
  } catch {
    return {};
  }
}

export const hasUsageConsent = (agentId: string): boolean => (CONSENT_AGENTS as readonly string[]).includes(agentId) && readUsageConsent()[agentId as ConsentAgent] === true;

export function setUsageConsent(agentId: ConsentAgent, granted: boolean): void {
  try {
    const next: Consent = { ...readUsageConsent() };
    if (granted) next[agentId] = true;
    else delete next[agentId];
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch { /* sem armazenamento: o consentimento simplesmente não persiste */ }
  window.dispatchEvent(new Event(EVENT));
}

const subscribe = (callback: () => void) => {
  window.addEventListener(EVENT, callback);
  return () => window.removeEventListener(EVENT, callback);
};
const snapshot = () => localStorage.getItem(KEY) ?? '';

/** Reage a ativar/desativar sem recarregar. */
export function useUsageConsent(agentId: string): boolean {
  useSyncExternalStore(subscribe, snapshot);
  return hasUsageConsent(agentId);
}
