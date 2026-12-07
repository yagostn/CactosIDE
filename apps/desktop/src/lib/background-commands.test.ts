import { describe, expect, it } from 'vitest';
import { applyCommandEvent } from './background-commands';

const bash = (background: boolean) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm dev', run_in_background: background } }] } });

describe('applyCommandEvent', () => {
  it('Claude: conta só o Bash em segundo plano até a tarefa terminar', () => {
    expect(applyCommandEvent([], bash(false), 0)).toEqual([]);
    let list = applyCommandEvent([], bash(true), 0);
    list = applyCommandEvent(list, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } }, 1);
    expect(list).toHaveLength(1);
    list = applyCommandEvent(list, { type: 'system', subtype: 'task_started', task_id: 'k', tool_use_id: 't1' }, 2);
    expect(applyCommandEvent(list, { type: 'system', subtype: 'task_notification', task_id: 'k', status: 'completed' }, 3)).toEqual([]);
  });

  it('Codex: o comando vive entre started e completed; evento alheio mantém a mesma lista', () => {
    const item = { id: 'c1', type: 'command_execution', command: 'cargo test' };
    const list = applyCommandEvent([], { type: 'item.started', item }, 0);
    expect(list).toEqual([{ id: 'c1', command: 'cargo test', startedAt: 0 }]);
    expect(applyCommandEvent(list, { type: 'turn.started' }, 1)).toBe(list);
    expect(applyCommandEvent(list, { type: 'item.completed', item }, 2)).toEqual([]);
  });
});
