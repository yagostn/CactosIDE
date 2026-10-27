import { describe, expect, it } from 'vitest';
import { dependencyLayers, progress, statusTone, taskActions, type OrchTask } from './orchestrator';

const task = (id: string, extra: Partial<OrchTask> = {}): OrchTask => ({
  id, projectPath: '/p', title: id, description: '', kind: 'task', assignee: 'claude', priority: 'medium', status: 'planned', dependsOn: [], files: [], criteria: [], sandbox: 'read-only', isolation: 'none', model: null,
  reviewOf: null, sessionId: null, worktreePath: null, branch: null, baseCheckpoint: null, result: null, error: null, blockedReason: null, approvalId: null, changedFiles: [], conflicts: [], attempts: 0, position: 1,
  createdBy: 'user', createdAt: '2026-10-27T10:00:00Z', updatedAt: '2026-10-27T10:00:00Z', startedAt: null, endedAt: null, ...extra,
});

describe('lógica de exibição da orquestração', () => {
  it('organiza o grafo de dependências em etapas e não trava com ciclo', () => {
    const layers = dependencyLayers([task('c', { dependsOn: ['b'] }), task('a'), task('b', { dependsOn: ['a'] }), task('r', { kind: 'review', reviewOf: 'c' })]);
    expect(layers.map((layer) => layer.map((t) => t.id))).toEqual([['a'], ['b'], ['c'], ['r']]);
    expect(dependencyLayers([task('x', { dependsOn: ['y'] }), task('y', { dependsOn: ['x'] })]).flat()).toHaveLength(2);
    expect(dependencyLayers([task('solta', { dependsOn: ['fora-do-filtro'] })])).toHaveLength(1);
  });

  it('progresso ignora canceladas e conta falhas e execuções', () => {
    expect(progress([task('a', { status: 'done' }), task('b', { status: 'running' }), task('c', { status: 'failed' }), task('d', { status: 'cancelled' })])).toEqual({ done: 1, total: 3, running: 1, failed: 1, percent: 33 });
    expect(progress([])).toEqual({ done: 0, total: 0, running: 0, failed: 0, percent: 0 });
  });

  it('só oferece ações que o backend aceita para cada status', () => {
    expect(taskActions(task('a', { status: 'running' }))).toMatchObject({ start: false, cancel: true, edit: false, delete: false, complete: false });
    expect(taskActions(task('a', { status: 'planned', assignee: null }))).toMatchObject({ start: false });
    expect(taskActions(task('a', { status: 'failed' }))).toMatchObject({ start: true, replan: true });
    expect(taskActions(task('a', { status: 'review', branch: 'cactos/x', worktreePath: '/w' }))).toMatchObject({ complete: true, review: true, integrate: true, start: true });
    expect(taskActions(task('a', { status: 'review', kind: 'review' })).review).toBe(false);
    expect(taskActions(task('a', { status: 'done' }))).toMatchObject({ edit: false, cancel: false, complete: false, review: true });
    expect(statusTone('failed')).toBe('danger');
    expect(statusTone('running')).toBe('accent');
  });
});
