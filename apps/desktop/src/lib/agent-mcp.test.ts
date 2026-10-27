import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionPlan } from './mcp-hub';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), tauri: { value: true } }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('./runtime', () => ({ get isTauriRuntime() { return mocks.tauri.value; } }));

import { launchNotice, mcpLaunchArgs, releaseMcpLease } from './agent-mcp';

const plan = (partial: Partial<SessionPlan>): SessionPlan => ({ agentId: 'claude', supported: true, how: 'x', injected: [], skipped: [], outOfScope: [], ...partial });

describe('MCPs no lançamento do agente', () => {
  beforeEach(() => { mocks.invoke.mockReset(); mocks.tauri.value = true; });

  it('pede ao backend a entrega "terminal" (sem segredos) para o projeto ativo', async () => {
    mocks.invoke.mockResolvedValue({ lease: 'lease-0123456789ab', args: ['--mcp-config', '/tmp/x.json'], plan: plan({ injected: ['github'] }) });
    const result = await mcpLaunchArgs('claude', '/work/app');
    expect(mocks.invoke).toHaveBeenCalledWith('mcp_hub_prepare_session', { request: { agentId: 'claude', projectPath: '/work/app', sandbox: 'terminal', delivery: 'terminal' } });
    expect(result.args).toEqual(['--mcp-config', '/tmp/x.json']);
    expect(result.lease).toBe('lease-0123456789ab');
  });

  it('falha do backend, host remoto e navegador comum não impedem o agente de abrir (sem MCP)', async () => {
    mocks.invoke.mockRejectedValue(new Error('cofre indisponível'));
    expect(await mcpLaunchArgs('claude', '/work/app')).toEqual({ args: [], plan: null, lease: null });
    mocks.invoke.mockClear();
    expect(await mcpLaunchArgs('claude', 'ssh://vps/app', true)).toEqual({ args: [], plan: null, lease: null });
    mocks.tauri.value = false;
    expect(await mcpLaunchArgs('claude', '/work/app')).toEqual({ args: [], plan: null, lease: null });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('resume o que foi e o que não foi disponibilizado', () => {
    expect(launchNotice(null)).toBeNull();
    expect(launchNotice(plan({}))).toBeNull();
    expect(launchNotice(plan({ injected: ['github', 'fs'], skipped: [{ name: 'banco', reason: 'desativado' }] }))).toBe('MCPs disponibilizados: github, fs. Não disponibilizado “banco”: desativado.');
  });

  it('liberar o lease chama o backend; sem lease, fora do desktop ou com erro nunca lança', async () => {
    mocks.invoke.mockResolvedValue(true);
    releaseMcpLease('lease-0123456789ab');
    expect(mocks.invoke).toHaveBeenCalledWith('mcp_hub_release_session', { lease: 'lease-0123456789ab' });
    mocks.invoke.mockClear();
    releaseMcpLease(null);
    releaseMcpLease(undefined);
    mocks.tauri.value = false;
    releaseMcpLease('lease-0123456789ab');
    expect(mocks.invoke).not.toHaveBeenCalled();
    mocks.tauri.value = true;
    mocks.invoke.mockRejectedValue(new Error('falha'));
    expect(() => releaseMcpLease('lease-0123456789ab')).not.toThrow();
  });
});
