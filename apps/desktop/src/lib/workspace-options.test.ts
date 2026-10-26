import { describe, expect, it } from 'vitest';
import {
  activeFilterCount,
  agentStatusKind,
  DEFAULT_WORKSPACE_OPTIONS,
  filterWorktrees,
  formatDuration,
  groupWorktrees,
  normalizeWorkspaceOptions,
  sortWorktrees,
  type WorktreeItem,
} from './workspace-options';

const item = (overrides: Partial<WorktreeItem>): WorktreeItem => ({
  key: 'k',
  projectId: 'p1',
  path: '/a',
  branch: 'main',
  primary: false,
  detached: false,
  hostId: 'local',
  status: 'none',
  recentAt: 0,
  ...overrides,
});

describe('opções do espaço de trabalho', () => {
  it('normaliza valores inválidos para os padrões', () => {
    const options = normalizeWorkspaceOptions({ groupBy: 'banana', layout: 'compact', properties: ['host', 'x'], projectIds: [1, 'a'] });
    expect(options.groupBy).toBe(DEFAULT_WORKSPACE_OPTIONS.groupBy);
    expect(options.layout).toBe('compact');
    expect(options.properties).toEqual(['host']);
    expect(options.projectIds).toEqual(['a']);
    expect(normalizeWorkspaceOptions(null)).toEqual(DEFAULT_WORKSPACE_OPTIONS);
  });

  it('filtra por host, projeto, branch padrão e HEAD desanexado', () => {
    const items = [
      item({ key: '1', primary: true }),
      item({ key: '2', detached: true, branch: null }),
      item({ key: '3', hostId: 'ssh-1' }),
      item({ key: '4', projectId: 'p2' }),
    ];
    const base = DEFAULT_WORKSPACE_OPTIONS;
    expect(filterWorktrees(items, { ...base, hideDefaultBranch: true }).map((i) => i.key)).toEqual(['2', '3', '4']);
    expect(filterWorktrees(items, { ...base, hideDetachedHead: true }).map((i) => i.key)).toEqual(['1', '3', '4']);
    expect(filterWorktrees(items, { ...base, host: 'ssh-1' }).map((i) => i.key)).toEqual(['3']);
    expect(filterWorktrees(items, { ...base, projectIds: ['p2'] }).map((i) => i.key)).toEqual(['4']);
  });

  it('ordena colocando o primário antes e priorizando atividade do agente', () => {
    const sorted = sortWorktrees(
      [item({ key: 'idle', branch: 'a', status: 'idle' }), item({ key: 'run', branch: 'z', status: 'running' }), item({ key: 'main', branch: 'm', primary: true })],
      'agent-activity',
    );
    expect(sorted.map((i) => i.key)).toEqual(['main', 'run', 'idle']);
  });

  it('agrupa por status na ordem de relevância e por projeto', () => {
    const items = [item({ key: '1', status: 'idle' }), item({ key: '2', status: 'running', projectId: 'p2' })];
    expect(groupWorktrees(items, 'status', () => 'x').map((group) => group.key)).toEqual(['running', 'idle']);
    expect(groupWorktrees(items, 'project', (id) => `Projeto ${id}`).map((group) => group.label)).toEqual(['Projeto p1', 'Projeto p2']);
    expect(groupWorktrees(items, 'none', () => '')).toHaveLength(1);
  });

  it('conta filtros ativos e mapeia status de agentes sem inferir modelo', () => {
    expect(activeFilterCount({ ...DEFAULT_WORKSPACE_OPTIONS, host: 'local', hideDetachedHead: true })).toBe(2);
    expect(agentStatusKind('running')).toBe('running');
    expect(agentStatusKind('exited')).toBe('none');
    expect(agentStatusKind(undefined)).toBe('none');
  });

  it('formata duração apenas com timestamp válido', () => {
    const now = Date.parse('2026-10-26T10:00:00Z');
    expect(formatDuration('2026-10-26T09:57:00Z', now)).toBe('3m');
    expect(formatDuration('2026-10-26T09:59:50Z', now)).toBe('agora');
    expect(formatDuration('2026-10-24T09:00:00Z', now)).toBe('2d');
    expect(formatDuration('invalid', now)).toBeNull();
  });
});
