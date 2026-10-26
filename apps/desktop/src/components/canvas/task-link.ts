/** Texto de uma tarefa para colar no terminal de um agente: UMA linha, limitada e sem Enter final (quem revisa e envia é o usuário). */
export const MAX_TASK_PROMPT = 1200;

export function taskPrompt(task: { title?: unknown; description?: unknown; externalUrl?: unknown; provider?: unknown; externalId?: unknown }): string {
  // eslint-disable-next-line no-control-regex
  const clean = (value: unknown) => (typeof value === 'string' ? value : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const title = clean(task.title) || 'Tarefa';
  const origin = [clean(task.provider), clean(task.externalId) && `#${clean(task.externalId)}`].filter(Boolean).join(' ');
  const url = typeof task.externalUrl === 'string' && /^https?:\/\//.test(task.externalUrl) ? clean(task.externalUrl) : '';
  const parts = [`Tarefa${origin ? ` (${origin})` : ''}: ${title}`, clean(task.description), url].filter(Boolean);
  const text = parts.join(' — ');
  return text.length > MAX_TASK_PROMPT ? `${text.slice(0, MAX_TASK_PROMPT - 1)}…` : text;
}
