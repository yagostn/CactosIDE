import { describe, expect, it } from 'vitest';
import type { AgentSessionRecord } from '@cactos-ide/shared-types';
import type { WorkspaceTab } from '../stores/workspace-tabs-store';
import { agentRows, terminalRows, isConnected, worktreeActivity } from './sidebar-activity';

const tab = (kind: WorkspaceTab['kind'], projectId: string, cwd?: string | null): WorkspaceTab => ({ id: `${kind}-${projectId}-${cwd}`, kind, projectId, workspaceId: null, title: 't', cwd });
const NOW = Date.parse('2026-10-26T12:00:00Z');
const session = (id: string, status: string, startedAt: string, extra: Partial<AgentSessionRecord> = {}): AgentSessionRecord => ({ id, agentId: 'claude', projectPath: '/p', cwd: '/p', externalSessionId: null, status, sandbox: 'read-only', createdAt: startedAt, startedAt, endedAt: null, preview: `Tarefa ${id}`, ...extra });

describe('isConnected', () => {
  it('abrir terminal, chat ou canvas do projeto já conta como conectado (raiz/primária)', () => {
    for (const kind of ['terminal', 'chat', 'canvas'] as const) expect(isConnected([tab(kind, 'p1')], 'p1', '/p1', true)).toBe(true);
  });
  it('outro projeto, arquivo ou ferramenta não contam', () => {
    expect(isConnected([tab('terminal', 'p2')], 'p1', '/p1', true)).toBe(false);
    expect(isConnected([tab('file', 'p1'), tab('tool', 'p1'), tab('home', 'p1')], 'p1', '/p1', true)).toBe(false);
  });
  it('terminal em worktree marca só aquele worktree; a raiz só a primária', () => {
    const tabs = [tab('terminal', 'p1', '/p1-wt')];
    expect(isConnected(tabs, 'p1', '/p1-wt', false)).toBe(true);
    expect(isConnected(tabs, 'p1', '/p1', true)).toBe(false);
    expect(isConnected([tab('canvas', 'p1')], 'p1', '/p1-wt', false)).toBe(false);
  });
});

describe('worktreeActivity', () => {
  it('fica amarelo com terminal ou agente em execução e verde quando ambos terminam', () => {
    const runningTab = { ...tab('terminal', 'p1', '/p'), live: true, busy: true };
    const ended = session('a', 'ended', '2026-10-26T11:00:00Z');
    expect(worktreeActivity([runningTab], [ended], 'p1', '/p', '/p')).toBe('running');
    // Aberto e parado, ou conversa já respondida, não ficam carregando.
    expect(worktreeActivity([{ ...runningTab, busy: false }], [session('c', 'completed', '2026-10-26T11:00:00Z')], 'p1', '/p', '/p')).toBe('complete');
    expect(worktreeActivity([{ ...runningTab, live: false }], [ended], 'p1', '/p', '/p')).toBe('complete');
    expect(worktreeActivity([], [session('b', 'running', '2026-10-26T11:00:00Z')], 'p1', '/p', '/p')).toBe('running');
  });
  it('intervenção e permissão prevalecem sobre outras execuções, sem afetar outro worktree', () => {
    const runningTab = { ...tab('terminal', 'p1', '/p'), live: true };
    const needsPermission = { ...tab('terminal', 'p1', '/p'), id: 'cli', attention: true };
    expect(worktreeActivity([runningTab, needsPermission], [], 'p1', '/p', '/p')).toBe('attention');
    expect(worktreeActivity([runningTab], [session('a', 'paused', '2026-10-26T11:00:00Z')], 'p1', '/p', '/p')).toBe('attention');
    expect(worktreeActivity([needsPermission], [], 'p1', '/p', '/p-wt')).toBe('complete');
  });
});

describe('agentRows', () => {
  it('lista os em uso primeiro, com título da 1ª pergunta e tempo', () => {
    const rows = agentRows([
      session('a', 'ended', '2026-10-26T11:40:00Z', { endedAt: '2026-10-26T11:50:00Z' }),
      session('b', 'running', '2026-10-26T11:55:00Z'),
    ], NOW);
    expect(rows.map((r) => [r.id, r.state])).toEqual([['b', 'running'], ['a', 'done']]);
    expect(rows[0]).toMatchObject({ title: 'Tarefa b', agentName: 'Claude Code', elapsed: '5m' });
    expect(rows[1].elapsed).toBe('10m');
  });
  it('encerrados há mais de 30 min somem e erro/aguardando aparecem', () => {
    const rows = agentRows([
      session('old', 'ended', '2026-10-26T09:00:00Z', { endedAt: '2026-10-26T09:30:00Z' }),
      session('w', 'waiting', '2026-10-26T11:00:00Z'),
      session('e', 'error', '2026-10-26T11:30:00Z'),
    ], NOW);
    expect(rows.map((r) => r.id)).toEqual(['w', 'e']);
  });
  it('limita a 8 linhas', () => {
    const many = Array.from({ length: 12 }, (_, i) => session(`s${i}`, 'running', '2026-10-26T11:00:00Z'));
    expect(agentRows(many, NOW)).toHaveLength(8);
  });
});

describe('terminalRows', () => {
  it('inclui terminais comuns e CLI somente no worktree correspondente', () => {
    const tabs: WorkspaceTab[] = [
      { ...tab('terminal', 'p1', null), id: 'cli-raiz', title: 'Codex CLI', agentId: 'codex' },
      { ...tab('terminal', 'p1', '/p-wt'), id: 'cli-worktree', title: 'Claude Code', agentId: 'claude' },
      { ...tab('terminal', 'p1', '/p-wt'), id: 'terminal-comum', agentId: undefined },
      { ...tab('terminal', 'p2', '/p-wt'), id: 'outro-projeto', agentId: 'codex' },
    ];
    expect(terminalRows(tabs, 'p1', '/p', '/p').map((row) => row.id)).toEqual(['cli-raiz']);
    expect(terminalRows(tabs, 'p1', '/p', '/p-wt')).toMatchObject([
      { id: 'cli-worktree', source: 'cli', agentId: 'claude', state: 'done' },
      { id: 'terminal-comum', source: 'terminal', agentId: null, state: 'open' },
    ]);
  });
});
