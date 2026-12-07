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

export type ChatLineLike = {
  id: string;
  role: 'user' | 'agent' | 'system';
  text: string;
  /** Linha de texto simples (agentes headless): linhas seguidas formam um único balão. */
  raw?: boolean;
  /** Atividade do agente (sem `kind`, a linha é texto). */
  kind?: 'thinking' | 'tool' | 'compact';
  /** Identidade da atividade, para não repetir entre histórico e ao vivo. */
  key?: string;
  category?: 'command' | 'read' | 'edit' | 'search' | 'tool';
  label?: string;
  detail?: string;
  status?: 'running' | 'done' | 'error';
  seconds?: number;
  tokens?: number;
  /** Momento do evento (ms). */
  at?: number;
  fromResult?: boolean;
  /** Estado dos arquivos antes desta pergunta (só quando comprovado). */
  checkpointId?: string;
  streaming?: boolean;
  /** Imagens anexadas à mensagem do usuário (miniaturas no balão). */
  media?: Array<{ path: string; name: string; mime: string; kind: 'image' | 'audio'; size: number }>;
};

/** Agentes que respondem por eventos estruturados (um evento = uma mensagem). Os demais enviam texto simples por linha. */
export const STRUCTURED_CHAT_AGENTS = ['codex', 'claude', 'gemini'];
export const isTextStreamAgent = (agentId: string) => !STRUCTURED_CHAT_AGENTS.includes(agentId);

/**
 * Acrescenta o conteúdo de um evento do agente. Eventos estruturados viram uma linha cada (vazios são ignorados);
 * linhas de texto simples ("raw") seguidas são juntadas no mesmo balão, preservando as quebras de parágrafo.
 */
export function appendAgentText<T extends ChatLineLike>(lines: T[], id: string, content: string | null, raw: boolean): T[] {
  if (raw) {
    const text = (content ?? '').replace(/\s+$/, '');
    const last = lines[lines.length - 1];
    if (last && last.role === 'agent' && last.raw) return [...lines.slice(0, -1), { ...last, text: `${last.text}\n${text}` }];
    if (!text.trim()) return lines;
    return [...lines, { id, role: 'agent', text, raw: true } as T];
  }
  const text = content?.trim();
  if (!text) return lines;
  return [...lines, { id, role: 'agent', text } as T];
}

/** Junta o histórico persistido com as linhas ao vivo sem duplicar (balões de texto simples comparam por prefixo). */
export function mergeHistoryLines<T extends ChatLineLike>(persisted: T[], live: T[]): T[] {
  const merged = [...persisted];
  for (const line of live) {
    if (line.kind) {
      if (merged.some((item) => item.kind === line.kind && item.key === line.key && item.detail === line.detail)) continue;
    } else if (line.raw) {
      const index = merged.findIndex((item) => item.raw && (item.text.startsWith(line.text) || line.text.startsWith(item.text)));
      if (index >= 0) {
        if (line.text.length > merged[index].text.length) merged[index] = { ...merged[index], text: line.text };
        continue;
      }
    } else if (merged.some((item) => !item.kind && item.role === line.role && item.text === line.text)) {
      // O id obtido no envio é mais preciso que o deduzido pelo horário; textos repetidos não o herdam.
      const twin = merged.findIndex((item) => item.role === line.role && item.text === line.text && Math.abs((item.at ?? 0) - (line.at ?? 0)) < 12_000);
      if (twin >= 0 && line.checkpointId) merged[twin] = { ...merged[twin], checkpointId: line.checkpointId };
      continue;
    }
    merged.push(line);
  }
  return merged;
}
