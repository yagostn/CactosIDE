import { describe, expect, it } from 'vitest';
import { externalTaskSchema } from '@cactos-ide/shared-types';
import {
  EXTERNAL_TASK_DRAG_TYPE,
  parseExternalTaskDrag,
  setExternalTaskDragPayload,
} from './taskhub-dnd';

const task = externalTaskSchema.parse({
  id: 'github:connection:42:scope:project:workspace',
  provider: 'github',
  connectionId: 'connection',
  externalId: '42',
  externalUrl: 'https://github.com/example/repo/issues/42',
  containerId: 'repo',
  cactosProjectId: 'project',
  cactosWorkspaceId: 'workspace',
  title: 'Corrigir o fluxo',
  description: 'Descrição real',
  status: 'open',
  priority: null,
  assignees: [],
  dueAt: null,
  updatedAt: '2026-10-24T00:00:00.000Z',
  syncedAt: '2026-10-24T00:00:00.000Z',
  capabilities: ['read'],
});

describe('Task Hub drag and drop', () => {
  it('serializa e valida uma tarefa externa real', () => {
    const values = new Map<string, string>();
    const transfer = {
      effectAllowed: 'none',
      setData: (type: string, value: string) => values.set(type, value),
      getData: (type: string) => values.get(type) ?? '',
    } as unknown as DataTransfer;
    setExternalTaskDragPayload(transfer, task);
    expect(transfer.effectAllowed).toBe('copy');
    expect(parseExternalTaskDrag(transfer)).toEqual(task);
    expect(values.has(EXTERNAL_TASK_DRAG_TYPE)).toBe(true);
  });

  it('ignora payload adulterado ou incompleto', () => {
    const transfer = {
      getData: () => JSON.stringify({ id: 'fake', title: 'não é tarefa normalizada' }),
    } as unknown as DataTransfer;
    expect(parseExternalTaskDrag(transfer)).toBeNull();
  });
});
