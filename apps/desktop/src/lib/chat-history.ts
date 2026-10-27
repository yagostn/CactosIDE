import type { AgentSessionRecord } from '@cactos-ide/shared-types';

const TITLE_MAX = 64;

/** Título da conversa: primeira linha da 1ª mensagem do usuário (sem o contexto de anexos), cortada. */
export function sessionTitle(session: Pick<AgentSessionRecord, 'id' | 'preview'>): string {
  const first = (session.preview ?? '').split(/Contexto de arquivos anexados/)[0].split('\n').map((line) => line.trim()).find(Boolean) ?? '';
  if (!first) return `Conversa ${session.id.slice(0, 6)}`;
  return first.length > TITLE_MAX ? `${first.slice(0, TITLE_MAX - 1).trimEnd()}…` : first;
}

/** "agora", "há 5 min", "há 3 h", "ontem" ou a data curta. */
export function relativeTime(iso: string, now = Date.now()): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  const minutes = Math.max(0, Math.round((now - time) / 60_000));
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'ontem';
  if (days < 7) return `há ${days} dias`;
  return new Date(time).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Filtra por título ou agente, ignorando acentos e maiúsculas. */
export function filterSessions(sessions: AgentSessionRecord[], query: string, agentName: (id: string) => string): AgentSessionRecord[] {
  const needle = normalize(query.trim());
  if (!needle) return sessions;
  return sessions.filter((session) => normalize(`${sessionTitle(session)} ${agentName(session.agentId)}`).includes(needle));
}
