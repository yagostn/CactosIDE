import { externalTaskSchema, type ExternalTask } from '@cactos-ide/shared-types';

export const EXTERNAL_TASK_DRAG_TYPE = 'application/x-cactos-external-task';

export function setExternalTaskDragPayload(dataTransfer: DataTransfer, task: ExternalTask): void {
  dataTransfer.effectAllowed = 'copy';
  dataTransfer.setData(EXTERNAL_TASK_DRAG_TYPE, JSON.stringify(task));
  dataTransfer.setData('text/plain', task.title);
}

export function parseExternalTaskDrag(dataTransfer: DataTransfer): ExternalTask | null {
  try {
    const raw = dataTransfer.getData(EXTERNAL_TASK_DRAG_TYPE);
    if (!raw) return null;
    const result = externalTaskSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
