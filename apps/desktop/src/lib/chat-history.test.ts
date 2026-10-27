import { describe, expect, it } from 'vitest';
import type { AgentSessionRecord } from '@cactos-ide/shared-types';
import { appendAgentText, filterSessions, isTextStreamAgent, mergeHistoryLines, relativeTime, sessionTitle, type ChatLineLike } from './chat-history';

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

describe('linhas de texto simples (agentes headless)', () => {
  const base = (): ChatLineLike[] => [{ id: 'u', role: 'user', text: 'oi' }];

  it('junta linhas raw seguidas num único balão, preservando parágrafos', () => {
    let lines = base();
    for (const text of ['Olá!', '', 'Segundo parágrafo', '- item']) lines = appendAgentText(lines, `l-${text}`, text, true);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ role: 'agent', raw: true, text: 'Olá!\n\nSegundo parágrafo\n- item' });
  });

  it('ignora linhas vazias iniciais e eventos estruturados vazios', () => {
    expect(appendAgentText(base(), 'x', '   ', true)).toHaveLength(1);
    expect(appendAgentText(base(), 'x', '  ', false)).toHaveLength(1);
    expect(appendAgentText(base(), 'x', ' texto ', false)[1]).toMatchObject({ text: 'texto' });
  });

  it('evento estruturado depois de raw abre um novo balão', () => {
    let lines = appendAgentText(base(), 'a', 'linha', true);
    lines = appendAgentText(lines, 'b', 'estruturado', false);
    lines = appendAgentText(lines, 'c', 'raw de novo', true);
    expect(lines.map((line) => line.text)).toEqual(['oi', 'linha', 'estruturado', 'raw de novo']);
  });

  it('mesclar histórico com ao vivo não duplica o balão (compara por prefixo) e mantém o mais completo', () => {
    const persisted: ChatLineLike[] = [...base(), { id: 'h', role: 'agent', text: 'a\nb', raw: true }];
    const live: ChatLineLike[] = [{ id: 'l', role: 'agent', text: 'a\nb\nc', raw: true }];
    const merged = mergeHistoryLines(persisted, live);
    expect(merged).toHaveLength(2);
    expect(merged[1].text).toBe('a\nb\nc');
    expect(mergeHistoryLines(persisted, [{ id: 'x', role: 'agent', text: 'a', raw: true }])).toHaveLength(2);
    expect(mergeHistoryLines(base(), [{ id: 'y', role: 'user', text: 'oi' }])).toHaveLength(1);
  });

  it('só Codex, Claude e Gemini usam eventos estruturados', () => {
    expect(['codex', 'claude', 'gemini'].some(isTextStreamAgent)).toBe(false);
    expect(['copilot', 'cursor-agent', 'kiro-cli', 'antigravity', 'grok'].every(isTextStreamAgent)).toBe(true);
  });
});
