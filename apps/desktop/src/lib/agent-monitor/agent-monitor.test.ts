import { describe, expect, it, vi } from 'vitest';
import type { AgentQuota } from '../../components/status-bar/status-model';
import { bindAgentEvents } from './events';
import { deriveActivity, classifyAgentEvent, formatRenewal, nextScanDelay, scanBasename, sessionWorkspace } from './activity';
import { readUsageHistory, recordUsageSample, type UsageHistory } from './history';
import { USAGE_HISTORY_KEY } from './history';
import { EMPTY_SCAN } from './contract';

const quota = (used: number, source = 'API de uso da conta'): AgentQuota => ({
  windows: [{ label: '5h', usedPercent: used, resetsAt: null }],
  source,
  fetchedAt: '2026-11-04T12:00:00.000Z',
  meters: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 1, totalTokens: 13, scope: 'sessao-local' },
});

const base = {
  installed: true,
  runningSessions: 0,
  sessions: [] as Array<{ status: string; projectPath: string }>,
  projectPath: '/work/a',
  externalEnabled: true,
  remote: false,
  scan: { ...EMPTY_SCAN, available: true, method: 'ps-name', observedAt: 1 },
  match: null,
};

describe('monitor de agentes', () => {
  it('classifica eventos do barramento sem inventar parada', () => {
    expect(classifyAgentEvent('token_count')).toBe('AgentUsageUpdated');
    expect(classifyAgentEvent('permission_request')).toBe('AgentWaitingApproval');
    expect(classifyAgentEvent('result')).toBe('AgentTaskCompleted');
    expect(classifyAgentEvent('agent_error')).toBe('AgentError');
    expect(classifyAgentEvent('texto livre')).toBeNull();
  });

  it('separa sessão deste workspace da de outro e não chama isso de parado', () => {
    expect(sessionWorkspace('/work/a', '/work/a')).toBe('current');
    expect(sessionWorkspace('/work/b', '/work/a')).toBe('other');
    const here = deriveActivity({ ...base, sessions: [{ status: 'running', projectPath: '/work/a' }] });
    expect(here).toMatchObject({ state: 'running', detail: 'Cactos IDE', pulse: true });
    const elsewhere = deriveActivity({ ...base, sessions: [{ status: 'running', projectPath: '/work/b' }] });
    expect(elsewhere.detail).toBe('Outro workspace');
    const external = deriveActivity({ ...base, match: { executable: 'claude', external: 1, integrated: 0, owned: 0, paused: 0 } });
    expect(external.detail).toBe('Terminal externo');
    const integrated = deriveActivity({ ...base, match: { executable: 'claude', external: 0, integrated: 1, owned: 0, paused: 0 } });
    expect(integrated.detail).toBe('Terminal integrado');
  });

  it('não declara disponível quando a leitura de processos falha, está desligada ou o host é remoto', () => {
    expect(deriveActivity({ ...base, scan: { ...EMPTY_SCAN, available: false, method: 'error', reason: 'ps indisponível' } }).state).toBe('unknown');
    expect(deriveActivity({ ...base, externalEnabled: false }).label).toBe('Atividade desconhecida');
    expect(deriveActivity({ ...base, remote: true }).detail).toMatch(/remoto/);
    expect(deriveActivity({ ...base, scan: null }).state).toBe('unknown');
    expect(deriveActivity(base)).toMatchObject({ state: 'available', pulse: false });
  });

  it('cobre espera, pausa, erro, desconexão e encerramento observado', () => {
    expect(deriveActivity({ ...base, sessions: [{ status: 'waiting_approval', projectPath: '/work/a' }] }).state).toBe('waiting');
    expect(deriveActivity({ ...base, sessions: [{ status: 'paused', projectPath: '/work/a' }] }).state).toBe('paused');
    expect(deriveActivity({ ...base, match: { executable: 'codex', external: 0, integrated: 0, owned: 0, paused: 1 } }).state).toBe('paused');
    expect(deriveActivity({ ...base, sessions: [{ status: 'failed', projectPath: '/work/a' }] }).state).toBe('error');
    expect(deriveActivity({ ...base, installed: false }).state).toBe('disconnected');
    expect(deriveActivity({ ...base, sessions: [], match: null }).label).not.toMatch(/parado/i);
  });

  it('grava só leituras novas, descarta histórico anterior à retenção e não aceita fonte vazia', () => {
    const empty: UsageHistory = { version: 1, samples: {} };
    const once = recordUsageSample(empty, 'codex', quota(10), 1_000, 30);
    const same = recordUsageSample(once, 'codex', quota(10), 2_000, 30);
    expect(same).toBe(once);
    const changed = recordUsageSample(once, 'codex', quota(11), 3_000, 30);
    expect(changed.samples.codex).toHaveLength(2);
    expect(changed.samples.codex[0].totalTokens).toBe(13);
    expect(JSON.stringify(changed)).not.toMatch(/accessToken|senha/i);
    const stale = recordUsageSample(empty, 'codex', quota(4), 1, 1);
    const kept = recordUsageSample(stale, 'codex', quota(5), 1 + 3 * 86_400_000, 1);
    expect(kept.samples.codex).toHaveLength(1);
    expect(recordUsageSample(empty, 'codex', { ...quota(1), source: '  ', windows: [] }, 10)).toBe(empty);
    localStorage.setItem(USAGE_HISTORY_KEY, '{"version":1,"samples":{"codex":[{"at":1}]}}');
    expect(readUsageHistory().samples.codex).toBeUndefined();
  });

  it('formata renovação e limita o intervalo depois de falhas', () => {
    const now = Date.parse('2026-11-04T12:00:00Z');
    expect(formatRenewal(new Date(now + 3 * 3_600_000 + 49 * 60_000).toISOString(), now)).toBe('3h 49min');
    expect(nextScanDelay(0, 30_000)).toBe(30_000);
    expect(nextScanDelay(3, 30_000)).toBe(120_000);
    expect(scanBasename('/usr/local/bin/Claude.EXE')).toBe('claude');
    expect(scanBasename('claude;rm')).toBeNull();
  });

  it('remove os listeners do barramento ao encerrar', async () => {
    const stops = [vi.fn(), vi.fn()];
    let call = 0;
    const listen = vi.fn(async () => stops[call++] ?? (() => undefined));
    const unbind = await bindAgentEvents(listen, vi.fn());
    unbind();
    expect(stops[0]).toHaveBeenCalledOnce();
    expect(stops[1]).toHaveBeenCalledOnce();
  });

  it('isola o sinal na sessão conhecida e ignora conteúdo', async () => {
    const seen: string[] = [];
    let handler: ((event: { payload: unknown }) => void) | undefined;
    const listen = vi.fn(async (name: string, next: (event: { payload: unknown }) => void) => {
      if (name === 'agent-event') handler = next;
      return () => undefined;
    });
    await bindAgentEvents(listen, (signal) => seen.push(signal));
    (handler as ((event: { payload: unknown }) => void) | undefined)?.({ payload: { sessionId: 's1', eventType: 'result', content: 'prompt secreto' } });
    expect(seen).toEqual(['AgentTaskCompleted']);
    expect(JSON.stringify(seen)).not.toContain('secreto');
  });
});
