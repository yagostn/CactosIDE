import { describe, expect, it, vi } from 'vitest';
import type { EnvironmentSnapshot } from '../lib/runtime';
import { hostSettings, isEnabled, readAgentSettings } from '../lib/agent-settings';
import { detectAgentsProgressively, providerState, setAgentEnabled, summarizeEnvironment } from './setup-service';

const setStatus = vi.hoisted(() => vi.fn());
vi.mock('../lib/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/runtime')>()),
  setEnvironmentItemStatus: setStatus,
}));

const item = (id: string, category: string, path: string | null, status = 'detected') => ({ id, environmentKey: 'local', projectPath: null, category, name: id, executable: id, path, version: path ? '1.0' : null, source: 's', status, compatibility: 'headless', capabilities: [], metadataJson: '{}', detectedAt: '', updatedAt: '' });

describe('setup-service', () => {
  it('resume ambiente: agentes detectados vs ausentes e itens git/gh', () => {
    const snapshot = { environmentKey: 'local', projectPath: null, os: 'macos', architecture: 'arm64', shell: 'zsh', shells: [], items: [item('claude', 'agent', '/bin/claude', 'active'), item('codex', 'agent', null), item('git', 'tooling', '/usr/bin/git')], stacks: [], tasks: [], languages: [], detectedAt: '' } as unknown as EnvironmentSnapshot;
    const summary = summarizeEnvironment(snapshot);
    expect(summary.agents.map((agent) => [agent.id, agent.detected, agent.status])).toEqual([['claude', true, 'active'], ['codex', false, 'detected']]);
    expect(summary.git?.id).toBe('git');
    expect(summary.gh).toBeNull();
  });

  it('estado de provedor: sem sessão precisa de autorização; conectado, disponível e não suportado com sessão', () => {
    const providers = [{ provider: 'trello', configured: true, label: 'Trello' }, { provider: 'notion', configured: false, label: 'Notion' }, { provider: 'github', configured: true, label: 'GitHub' }] as never;
    const connections = [{ id: 'c', provider: 'github', status: 'active', error: null }] as never;
    expect(providerState('trello', false, null, null)).toBe('needs-auth');
    expect(providerState('trello', true, providers, connections)).toBe('available');
    expect(providerState('notion', true, providers, connections)).toBe('unsupported');
    expect(providerState('github', true, providers, connections)).toBe('connected');
    expect(providerState('jira', true, providers, connections)).toBe('unsupported');
  });
});

describe('detectAgentsProgressively', () => {
  const raw = (id: string, found = true) => ({ item: item(id, 'agent', found ? `/bin/${id}` : null) as never, elapsedMs: 5, cached: false });

  it('entrega cada resultado assim que chega, respeita o limite de concorrência e mede primeiro/total', async () => {
    let running = 0;
    let peak = 0;
    const detect = async (id: string) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, id === 'a' ? 30 : 5));
      running -= 1;
      return raw(id);
    };
    const order: string[] = [];
    const timing = await detectAgentsProgressively(['a', 'b', 'c', 'd', 'e', 'f'], ({ agent }) => order.push(agent.id), { detect, limit: 2 });
    expect(peak).toBeLessThanOrEqual(2);
    expect(order).toHaveLength(6);
    expect(order[0]).not.toBe('a');
    expect(timing.firstMs).not.toBeNull();
    expect(timing.totalMs).toBeGreaterThanOrEqual(timing.firstMs!);
  });

  it('cancelar descarta respostas obsoletas e não inicia novas chamadas', async () => {
    const controller = new AbortController();
    const started: string[] = [];
    const detect = async (id: string) => {
      started.push(id);
      await new Promise((resolve) => setTimeout(resolve, 10));
      controller.abort();
      return raw(id);
    };
    const received: string[] = [];
    await detectAgentsProgressively(['a', 'b', 'c', 'd'], ({ agent }) => received.push(agent.id), { detect, limit: 1, signal: controller.signal });
    expect(received).toEqual([]);
    expect(started).toEqual(['a']);
  });

  it('falha de um agente vira "não instalado" sem derrubar os outros', async () => {
    const detect = async (id: string) => { if (id === 'b') throw new Error('x'); return raw(id); };
    const results: Array<[string, boolean]> = [];
    await detectAgentsProgressively(['a', 'b', 'c'], ({ agent }) => results.push([agent.id, agent.detected]), { detect });
    expect(results.sort()).toEqual([['a', true], ['b', false], ['c', true]]);
  });

  it('repassa refresh ao backend', async () => {
    const calls: boolean[] = [];
    await detectAgentsProgressively(['a'], () => undefined, { refresh: true, detect: async (id, refresh) => { calls.push(refresh); return raw(id); } });
    expect(calls).toEqual([true]);
  });
});

describe('ativação explícita do agente', () => {
  it('só habilita Chat/Canvas após o backend persistir a escolha', async () => {
    localStorage.clear();
    setStatus.mockReset().mockResolvedValue(undefined);
    expect(isEnabled(hostSettings(readAgentSettings(), 'local'), 'claude')).toBe(false);
    await setAgentEnabled('local', 'claude', true);
    expect(setStatus).toHaveBeenCalledWith('local', null, 'claude', 'active');
    expect(isEnabled(hostSettings(readAgentSettings(), 'local'), 'claude')).toBe(true);
    await setAgentEnabled('local', 'claude', false);
    expect(setStatus).toHaveBeenCalledWith('local', null, 'claude', 'ignored');
    expect(isEnabled(hostSettings(readAgentSettings(), 'local'), 'claude')).toBe(false);
  });

  it('não habilita localmente quando a persistência no backend falha', async () => {
    localStorage.clear();
    setStatus.mockReset().mockRejectedValue(new Error('sem permissão'));
    await expect(setAgentEnabled('local', 'codex', true)).rejects.toThrow('sem permissão');
    expect(isEnabled(hostSettings(readAgentSettings(), 'local'), 'codex')).toBe(false);
  });
});
