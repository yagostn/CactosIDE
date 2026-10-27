import { describe, expect, it } from 'vitest';
import type { AgentSessionRecord } from '@cactos-ide/shared-types';
import { filterSessions, relativeTime, sessionTitle } from './chat-history';

const session = (id: string, preview: string | null, agentId = 'claude') => ({ id, preview, agentId }) as AgentSessionRecord;

describe('chat-history', () => {
  it('titula pela primeira linha da pergunta, sem o contexto de anexos, e corta títulos longos', () => {
    expect(sessionTitle(session('abcdef123', '  Corrija o login\nmais detalhes'))).toBe('Corrija o login');
    expect(sessionTitle(session('abcdef123', 'Revise isto\n\nContexto de arquivos anexados pelo usuário:\n--- a.ts ---'))).toBe('Revise isto');
    expect(sessionTitle(session('abcdef123', 'x'.repeat(200))).length).toBe(64);
    expect(sessionTitle(session('abcdef123', null))).toBe('Conversa abcdef');
    expect(sessionTitle(session('abcdef123', '   '))).toBe('Conversa abcdef');
  });
  it('tempo relativo', () => {
    const now = Date.parse('2026-10-26T12:00:00Z');
    expect(relativeTime('2026-10-26T11:59:40Z', now)).toBe('agora');
    expect(relativeTime('2026-10-26T11:55:00Z', now)).toBe('há 5 min');
    expect(relativeTime('2026-10-26T09:00:00Z', now)).toBe('há 3 h');
    expect(relativeTime('2026-10-25T09:00:00Z', now)).toBe('ontem');
    expect(relativeTime('2026-10-22T12:00:00Z', now)).toBe('há 4 dias');
    expect(relativeTime('lixo', now)).toBe('');
  });
  it('filtra por título ou agente ignorando acento', () => {
    const list = [session('1', 'Corrigir autenticação'), session('2', 'Outra coisa', 'codex')];
    const name = (id: string) => (id === 'codex' ? 'Codex CLI' : 'Claude Code');
    expect(filterSessions(list, 'autenticacao', name).map((s) => s.id)).toEqual(['1']);
    expect(filterSessions(list, 'codex', name).map((s) => s.id)).toEqual(['2']);
    expect(filterSessions(list, '  ', name)).toHaveLength(2);
  });
});
