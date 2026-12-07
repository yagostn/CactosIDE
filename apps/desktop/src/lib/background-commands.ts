/** Comandos que o agente está executando, lidos dos eventos ao vivo do Claude Code e do Codex. */
export type BackgroundCommand = { id: string; command: string; startedAt: number; taskId?: string };

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const addCommand = (list: BackgroundCommand[], id: string, command: string, now: number) =>
  !id || !command || list.some((item) => item.id === id) ? list : [...list, { id, command, startedAt: now }];

/** Devolve a mesma lista quando o evento não muda nada, para não re-renderizar o chat. */
export function applyCommandEvent(list: BackgroundCommand[], raw: unknown, now: number): BackgroundCommand[] {
  const event = record(raw);
  const remove = (match: (item: BackgroundCommand) => boolean) => (list.some(match) ? list.filter((item) => !match(item)) : list);

  // Codex: o comando fica ativo entre item.started e item.completed.
  const item = record(event.item);
  if (item.type === 'command_execution') {
    if (event.type === 'item.started') return addCommand(list, text(item.id), text(item.command), now);
    if (event.type === 'item.completed') return remove((entry) => entry.id === text(item.id));
    return list;
  }

  // Claude Code: só o Bash marcado para segundo plano; ele termina por um aviso da própria tarefa.
  if (event.type === 'system') {
    const taskId = text(event.task_id);
    const toolId = text(event.tool_use_id);
    if (event.subtype === 'task_started' && taskId && list.some((entry) => entry.id === toolId)) {
      return list.map((entry) => (entry.id === toolId ? { ...entry, taskId } : entry));
    }
    const status = text(event.status) || text(record(event.patch).status);
    if ((event.subtype === 'task_notification' || event.subtype === 'task_updated') && ['completed', 'failed', 'stopped', 'killed'].includes(status)) {
      return remove((entry) => (Boolean(taskId) && entry.taskId === taskId) || (Boolean(toolId) && entry.id === toolId));
    }
    return list;
  }
  const content = record(event.message).content;
  if (!Array.isArray(content)) return list;
  let next = list;
  for (const block of content.map(record)) {
    const input = record(block.input);
    if (block.type === 'tool_use' && block.name === 'Bash' && input.run_in_background === true) {
      next = addCommand(next, text(block.id), text(input.command), now);
    } else if (block.type === 'tool_result' && block.is_error === true && next.some((entry) => entry.id === text(block.tool_use_id))) {
      next = next.filter((entry) => entry.id !== text(block.tool_use_id));
    }
  }
  return next;
}

