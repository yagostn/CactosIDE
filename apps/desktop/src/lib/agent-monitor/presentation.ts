import type { AgentAuthState } from '../runtime';
import type { OperationalState } from './contract';

/**
 * Apresentação do monitor de agentes: converte os sinais reais (instalação, atividade, login, consumo) nos estados e tons
 * mostrados no painel. Puro: nenhuma leitura nova acontece aqui. Instalado ≠ em execução; autenticado ≠ consumo disponível.
 */
export type DisplayKey = 'running' | 'available' | 'waiting' | 'paused' | 'auth-required' | 'not-installed' | 'error' | 'unknown';
export type DisplayTone = 'run' | 'idle' | 'warn' | 'danger';
export type DisplayState = { key: DisplayKey; label: string; tone: DisplayTone; origin: string | null };

type ActivityLike = { state: OperationalState; label: string; detail: string };

export function displayState(input: { installed: boolean; activity: ActivityLike; auth?: AgentAuthState | 'checking' | null }): DisplayState {
  const { installed, activity, auth } = input;
  if (!installed || activity.state === 'disconnected') return { key: 'not-installed', label: 'Não instalado', tone: 'idle', origin: null };
  if (activity.state === 'error') return { key: 'error', label: 'Erro', tone: 'danger', origin: null };
  // Execução confirmada vence qualquer dúvida de login: a CLI está de fato trabalhando.
  if (activity.state === 'running') return { key: 'running', label: 'Em execução', tone: 'run', origin: activity.detail || null };
  if (activity.state === 'waiting') return { key: 'waiting', label: 'Aguardando aprovação', tone: 'warn', origin: null };
  if (activity.state === 'paused') return { key: 'paused', label: 'Pausado', tone: 'idle', origin: null };
  if (auth === 'not-confirmed') return { key: 'auth-required', label: 'Autenticação necessária', tone: 'warn', origin: null };
  if (activity.state === 'available') return { key: 'available', label: 'Disponível', tone: 'idle', origin: null };
  return { key: 'unknown', label: 'Status desconhecido', tone: 'idle', origin: null };
}

/** Texto do indicador: a origem só entra quando a execução é confirmada ("Em execução — Cactos IDE"). */
export const displayText = (state: DisplayState): string => (state.key === 'running' && state.origin ? `${state.label} — ${state.origin}` : state.label);

export type UsageTone = 'low' | 'high' | 'limit';
/** Verde até 69%, amarelo de 70% a 89%, vermelho a partir de 90% (percentual SEMPRE de uso, nunca de disponibilidade). */
export const usageTone = (usedPercent: number): UsageTone => (usedPercent >= 90 ? 'limit' : usedPercent >= 70 ? 'high' : 'low');
export const clampPercent = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0);

/** Rótulo curto da janela para o cartão compacto. */
export function shortWindow(label: string): string {
  if (label === 'sem' || label === '7d') return 'Semanal';
  return label;
}

export const STALE_AFTER_MS = 30 * 60_000;
export type Freshness = { stale: boolean; at: number | null };

/** Dado mais velho que `maxAgeMs` continua visível, mas marcado como desatualizado, com o horário da leitura. */
export function freshness(fetchedAt: string | null | undefined, now: number, maxAgeMs = STALE_AFTER_MS): Freshness {
  const at = fetchedAt ? Date.parse(fetchedAt) : NaN;
  if (!Number.isFinite(at)) return { stale: false, at: null };
  return { stale: now - at > maxAgeMs, at };
}

export const clock = (at: number): string => new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export type PanelSummary = { detected: number; running: number; withUsage: number };
export function summarize(cards: Array<{ installed: boolean; custom: boolean; state: OperationalState; hasUsage: boolean }>): PanelSummary {
  const visible = cards.filter((card) => card.installed || card.custom || card.state === 'running');
  return { detected: visible.length, running: visible.filter((card) => card.state === 'running').length, withUsage: visible.filter((card) => card.hasUsage).length };
}
