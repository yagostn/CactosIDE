import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { isTauriRuntime } from './runtime';

export type TaskAttachment = {
  id: string;
  name: string;
  path: string;
  size: number;
  mime: string;
  isImage: boolean;
  createdAt: string;
};

type ImportedTaskAttachment = Omit<TaskAttachment, 'createdAt'>;

export async function chooseAndImportTaskAttachments(projectId: string, taskId: string): Promise<TaskAttachment[]> {
  if (!isTauriRuntime) throw new Error('Anexos exigem a janela desktop.');
  const selected = await open({
    directory: false,
    multiple: true,
    title: 'Adicionar arquivos ou imagens à tarefa',
  });
  const paths = Array.isArray(selected) ? selected : typeof selected === 'string' ? [selected] : [];
  const createdAt = new Date().toISOString();
  const attachments: TaskAttachment[] = [];
  try {
    for (const sourcePath of paths) {
      const imported = await invoke<ImportedTaskAttachment>('import_task_attachment', { projectId, taskId, sourcePath });
      attachments.push({ ...imported, createdAt });
    }
  } catch (error) {
    await Promise.allSettled(attachments.map((attachment) => deleteTaskAttachment(projectId, taskId, attachment.path)));
    throw error;
  }
  return attachments;
}

export async function deleteTaskAttachment(projectId: string, taskId: string, path: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('delete_task_attachment', { projectId, taskId, path });
}

export async function taskAttachmentPreview(path: string): Promise<string | null> {
  if (!isTauriRuntime) return null;
  return invoke<string | null>('attachment_preview', { path });
}

export async function revealTaskAttachment(path: string): Promise<void> {
  if (!isTauriRuntime) throw new Error('Anexos exigem a janela desktop.');
  await invoke('reveal_attachment', { path });
}
