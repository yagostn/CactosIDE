import { describe, expect, it } from 'vitest';
import { associateProject, bindLabel, groupByProcess, isLikelyWebPort, portUrl } from './ports';
import type { ListeningPort } from './workspace-tools';

const port = (overrides: Partial<ListeningPort>): ListeningPort => ({ pid: 1, processName: 'node', command: 'node x', user: 'u', protocol: 'TCP', address: '127.0.0.1', port: 3000, startedAt: null, uptime: null, cwd: null, signature: 's', paused: false, ownedByCurrentUser: true, protectedReason: null, ...overrides });

describe('portas locais', () => {
  it('só sugere link http para binds locais em portas que não são de banco/SSH', () => {
    expect(isLikelyWebPort(port({}))).toBe(true);
    expect(isLikelyWebPort(port({ address: '0.0.0.0', port: 5173 }))).toBe(true);
    expect(isLikelyWebPort(port({ port: 5432 }))).toBe(false);
    expect(isLikelyWebPort(port({ address: '192.168.0.10' }))).toBe(false);
    expect(portUrl(3000)).toBe('http://localhost:3000');
    expect(bindLabel('0.0.0.0')).toMatch(/todas as interfaces/);
    expect(bindLabel('127.0.0.1')).toMatch(/somente local/);
  });

  it('agrupa por processo (IPv4/IPv6) e associa ao projeto mais específico', () => {
    const groups = groupByProcess([port({ pid: 2, port: 8080 }), port({ pid: 1, port: 3000 }), port({ pid: 1, port: 3000, address: '::1' })]);
    expect(groups.map((group) => group.pid)).toEqual([1, 2]);
    expect(groups[0].ports).toHaveLength(2);
    const roots = [{ id: 'a', name: 'Raiz', path: '/w/app' }, { id: 'b', name: 'Worktree', path: '/w/app/wt' }];
    expect(associateProject('/w/app/wt/pkg', roots)?.id).toBe('b');
    expect(associateProject('/w/app2', roots)).toBeNull();
    expect(associateProject(null, roots)).toBeNull();
  });
});
