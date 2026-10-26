import { describe, expect, it } from 'vitest';
import type { AgentAdapterInfo } from '@cactos-ide/shared-types';
import { describeQuota, fetchAgentQuota, fitItems, formatReset, toAgentStatus } from './status-model';

const adapter: AgentAdapterInfo = { id: 'claude', provider: 'anthropic', displayName: 'Claude Code', executable: 'claude', installed: true, version: '2.1', capabilities: [], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' };

describe('barra de status: agentes e cotas', () => {
  it('sem dados verificados mostra Indisponível e nunca inventa número', async () => {
    const status = toAgentStatus(adapter, 0, await fetchAgentQuota(adapter));
    const view = describeQuota(status);
    expect(view).toMatchObject({ available: false, label: 'Indisponível', tone: 'muted' });
    expect(view.tooltip).toMatch(/não estima/);
    expect(view.label).not.toMatch(/\d/);
  });

  it('com dados verificados mostra restante, reset real, fonte e horário', () => {
    const now = Date.parse('2026-10-26T10:00:00Z');
    const status = toAgentStatus(adapter, 1, { usedPercent: 82.4, resetsAt: '2026-10-26T12:30:00Z', source: 'API do provedor', fetchedAt: '2026-10-26T09:59:00Z' });
    const view = describeQuota(status, now);
    expect(view.available).toBe(true);
    expect(view.label).toBe('18% · 2h30');
    expect(view.tone).toBe('warn');
    expect(view.tooltip).toContain('82% usado');
    expect(view.tooltip).toContain('API do provedor');
    expect(describeQuota({ ...status, quota: { ...status.quota!, usedPercent: 95 } }, now).tone).toBe('danger');
    expect(describeQuota({ ...status, quota: { ...status.quota!, usedPercent: 10 } }, now).tone).toBe('ok');
  });

  it('formata reset e limita percentuais inválidos', () => {
    const now = Date.parse('2026-10-26T10:00:00Z');
    expect(formatReset('2026-10-26T10:20:00Z', now)).toBe('20min');
    expect(formatReset('2026-10-29T10:00:00Z', now)).toBe('3d');
    expect(formatReset('lixo', now)).toBeNull();
    const view = describeQuota({ name: 'X', quota: { usedPercent: 250, resetsAt: null, source: 's', fetchedAt: '2026-10-26T10:00:00Z' } }, now);
    expect(view.label).toBe('0%');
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
