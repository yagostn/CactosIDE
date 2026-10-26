import { describe, expect, it } from 'vitest';
import type { EnvironmentSnapshot } from '../lib/runtime';
import { providerState, summarizeEnvironment } from './setup-service';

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
