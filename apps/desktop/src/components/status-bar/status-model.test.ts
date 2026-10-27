import { describe, expect, it } from 'vitest';
import type { AgentAdapterInfo } from '@cactos-ide/shared-types';
import { describeQuota, fetchAgentQuota, fitItems, formatReset, toAgentStatus } from './status-model';

const adapter: AgentAdapterInfo = { id: 'claude', provider: 'anthropic', displayName: 'Claude Code', executable: 'claude', installed: true, version: '2.1', capabilities: [], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' };

describe('barra de status: agentes e cotas', () => {
  it('sem dados verificados mostra Indisponível e nunca inventa número', async () => {
    const status = toAgentStatus(adapter, 0, await fetchAgentQuota(adapter, async () => null));
    const view = describeQuota(status);
    expect(view).toMatchObject({ available: false, label: 'Indisponível', tone: 'muted' });
    expect(view.tooltip).toMatch(/não estima/);
    expect(view.label).not.toMatch(/\d/);
  });

  it('com dados reais mostra "usado% tempo" por janela, como no Orca', async () => {
    const now = Date.parse('2026-10-26T10:00:00Z');
    const quota = await fetchAgentQuota(adapter, async () => ({
      agentId: 'codex', source: 'Sessões locais do Codex CLI', observedAt: Date.parse('2026-10-26T09:59:00Z') / 1000,
      windows: [{ label: '5h', usedPercent: 17, resetsAt: (now + 17 * 60_000) / 1000 }, { label: 'sem', usedPercent: 9.4, resetsAt: (now + (6 * 24 + 9) * 3_600_000) / 1000 }],
    }));
    const view = describeQuota(toAgentStatus(adapter, 0, quota), now);
    expect(view.available).toBe(true);
    expect(view.label).toBe('17% 17m · 9% 6d 9h');
    expect(view.tone).toBe('ok');
    expect(view.tooltip).toContain('janela 5h: 17% usado');
    expect(view.tooltip).toContain('Sessões locais do Codex CLI');
  });

  it('o tom sobe com a janela mais cheia e percentuais inválidos são limitados', () => {
    const now = Date.parse('2026-10-26T10:00:00Z');
    const q = (used: number) => ({ windows: [{ label: '5h', usedPercent: used, resetsAt: null }], source: 's', fetchedAt: '' });
    expect(describeQuota({ name: 'X', quota: q(95) }, now).tone).toBe('danger');
    expect(describeQuota({ name: 'X', quota: q(75) }, now).tone).toBe('warn');
    expect(describeQuota({ name: 'X', quota: q(250) }, now).label).toBe('100%');
    expect(describeQuota({ name: 'X', quota: q(Number.NaN) }, now).label).toBe('0%');
  });

  it('formata o tempo até zerar', () => {
    const now = Date.parse('2026-10-26T10:00:00Z');
    expect(formatReset('2026-10-26T10:20:00Z', now)).toBe('20m');
    expect(formatReset('2026-10-26T12:30:00Z', now)).toBe('2h 30m');
    expect(formatReset('2026-10-26T15:00:00Z', now)).toBe('5h');
    expect(formatReset('2026-11-01T19:00:00Z', now)).toBe('6d 9h');
    expect(formatReset('2026-10-29T10:00:00Z', now)).toBe('3d');
    expect(formatReset('lixo', now)).toBeNull();
  });

  it('distribui itens pela largura reservando espaço para o menu Mais', () => {
    const widths = [{ id: 'host', width: 80 }, { id: 'branch', width: 150 }, { id: 'a', width: 90 }, { id: 'b', width: 90 }];
    expect(fitItems(widths, 1000, 4, 32)).toEqual({ visible: ['host', 'branch', 'a', 'b'], hidden: [] });
    const narrow = fitItems(widths, 300, 4, 32);
    expect(narrow.visible).toEqual(['host', 'branch']);
    expect(narrow.hidden).toEqual(['a', 'b']);
    expect(fitItems(widths, 60, 4, 32).visible).toEqual([]);
  });
});
