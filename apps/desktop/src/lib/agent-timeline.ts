import { appendAgentText, type ChatLineLike } from './chat-history';

export type ToolCategory = 'command' | 'read' | 'edit' | 'search' | 'tool';

export type TimelineEvent = { id: string; eventType: string; content: string | null; raw: unknown; at: number };

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(obj) : []);

const CLAUDE_TOOLS: Record<string, ToolCategory> = {
  Bash: 'command', Read: 'read', Edit: 'edit', Write: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit', Grep: 'search', Glob: 'search', WebSearch: 'search', WebFetch: 'search',
  run_shell_command: 'command', read_file: 'read', write_file: 'edit', replace: 'edit', search_file_content: 'search', glob: 'search', google_web_search: 'search',
};

const toolDetail = (input: Json): string =>
  str(input.command) || str(input.file_path) || str(input.path) || str(input.pattern) || str(input.query) || str(input.url) || str(input.description);

/** Posição inicial do turno atual (logo depois da última mensagem do usuário). */
const turnStart = (lines: ChatLineLike[]) => {
  for (let index = lines.length - 1; index >= 0; index -= 1) if (lines[index].role === 'user') return index + 1;
  return 0;
};

function addText(lines: ChatLineLike[], event: TimelineEvent, text: string, fromResult = false, isError = false): ChatLineLike[] {
  const clean = text.trim();
  if (!clean) return lines;
  const turn = lines.slice(turnStart(lines)).filter((line) => line.role === 'agent' && !line.kind);
  // O `result` final repete a resposta: só aparece quando o turno não teve texto (ex.: erro).
  if (fromResult && turn.length && (!isError || turn.some((line) => line.text === clean))) return lines;
  if (turn.some((line) => line.fromResult && line.text === clean)) return lines;
  return [...lines, { id: event.id, role: 'agent', text: clean, at: event.at, ...(fromResult ? { fromResult } : {}) }];
}

function addThinking(lines: ChatLineLike[], event: TimelineEvent, text: string, key: string): ChatLineLike[] {
  const since = lines[lines.length - 1]?.at;
  const seconds = since ? Math.max(1, Math.round((event.at - since) / 1000)) : undefined;
  return [...lines, { id: event.id, role: 'agent', kind: 'thinking', text: text.trim(), key, seconds, at: event.at }];
}

function upsertTool(lines: ChatLineLike[], event: TimelineEvent, key: string, patch: Partial<ChatLineLike>): ChatLineLike[] {
  const start = turnStart(lines);
  const index = lines.findIndex((line, position) => position >= start && line.kind === 'tool' && line.key === key);
  if (index < 0) {
    // Resultado sem a chamada correspondente não tem o que mostrar.
    if (!patch.category) return lines;
    return [...lines, { id: event.id, role: 'agent', kind: 'tool', text: '', key, status: 'running', at: event.at, ...patch }];
  }
  const next = [...lines];
  next[index] = { ...next[index], ...patch, at: event.at };
  return next;
}

/** Converte um evento do agente (Claude, Codex, Gemini ou texto simples) em linhas da conversa. */
export function appendAgentEvent(lines: ChatLineLike[], event: TimelineEvent): ChatLineLike[] {
  if (event.eventType === 'stderr') return lines;
  if (event.eventType === 'raw') return appendAgentText(lines, event.id, event.content, true);
  const raw = obj(event.raw);
  const type = str(raw.type) || event.eventType;

  if (type === 'assistant' || type === 'user') {
    // Conversa interna de subagentes e devoluções de ferramenta não são mensagens do usuário.
    if (raw.parent_tool_use_id) return lines;
    const blocks = list(obj(raw.message).content);
    if (!blocks.length) return type === 'assistant' ? addText(lines, event, event.content ?? '') : lines;
    return blocks.reduce((current, block, position) => {
      const part = { ...event, id: `${event.id}-${position}` };
      if (block.type === 'tool_result') return upsertTool(current, part, str(block.tool_use_id), { status: block.is_error ? 'error' : 'done' });
      if (type === 'user') return current;
      if (block.type === 'text') return addText(current, part, str(block.text));
      if (block.type === 'thinking') return addThinking(current, part, str(block.thinking), str(block.signature) || `${str(obj(raw.message).id)}:${str(block.thinking).slice(0, 80)}`);
      if (block.type === 'tool_use') return upsertTool(current, part, str(block.id), { category: CLAUDE_TOOLS[str(block.name)] ?? 'tool', label: str(block.name), detail: toolDetail(obj(block.input)) });
      return current;
    }, lines);
  }

  if (type === 'system') {
    if (raw.subtype !== 'compact_boundary') return lines;
    const meta = obj(raw.compact_metadata);
    return [...lines, { id: event.id, role: 'agent', kind: 'compact', text: '', key: str(raw.uuid) || `compact:${String(meta.pre_tokens ?? '')}`, tokens: typeof meta.pre_tokens === 'number' ? meta.pre_tokens : undefined, at: event.at }];
  }

  if (type.startsWith('item.')) {
    const item = obj(raw.item);
    const kind = str(item.type);
    const done = type === 'item.completed';
    if (kind === 'agent_message') return done ? addText(lines, event, str(item.text) || (event.content ?? '')) : lines;
    if (kind === 'reasoning') return done ? addThinking(lines, event, str(item.text), `${str(item.id)}:${str(item.text).slice(0, 80)}`) : lines;
    const failed = str(item.status) === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0);
    const tool: [ToolCategory, string, string] | null =
      kind === 'command_execution' ? ['command', 'Comando', str(item.command)]
      : kind === 'file_change' ? ['edit', 'Edição', list(item.changes).map((change) => str(change.path)).join(', ')]
      : kind === 'web_search' ? ['search', 'Busca', str(item.query)]
      : kind === 'mcp_tool_call' ? ['tool', str(item.tool) || 'MCP', str(item.server)]
      : null;
    if (!tool) return addText(lines, event, event.content ?? '');
    return upsertTool(lines, event, str(item.id) || event.id, { category: tool[0], label: tool[1], detail: tool[2], status: !done ? 'running' : failed ? 'error' : 'done' });
  }

  // Gemini: mensagens em pedaços e ferramentas em eventos próprios.
  if (type === 'message' && typeof raw.content === 'string') {
    if (raw.role !== 'assistant') return lines;
    const last = lines[lines.length - 1];
    if (raw.delta && last?.role === 'agent' && last.streaming) return [...lines.slice(0, -1), { ...last, text: last.text + raw.content, at: event.at }];
    return raw.content.trim() ? [...lines, { id: event.id, role: 'agent', text: raw.content, streaming: Boolean(raw.delta), at: event.at }] : lines;
  }
  if (type === 'tool_use') return upsertTool(lines, event, str(raw.tool_id), { category: CLAUDE_TOOLS[str(raw.tool_name)] ?? 'tool', label: str(raw.tool_name), detail: toolDetail(obj(raw.parameters)) });
  if (type === 'tool_result') return upsertTool(lines, event, str(raw.tool_id), { status: raw.status === 'error' ? 'error' : 'done' });

  return addText(lines, event, event.content ?? '', type === 'result', raw.is_error === true);
}

const PHRASES: Record<ToolCategory, [string, string, string]> = {
  command: ['executou', 'comando', 'comandos'],
  read: ['leu', 'arquivo', 'arquivos'],
  edit: ['editou', 'arquivo', 'arquivos'],
  search: ['fez', 'busca', 'buscas'],
  tool: ['usou', 'ferramenta', 'ferramentas'],
};

/** "Executou 4 comandos e leu 1 arquivo". */
export function toolSummary(tools: Array<Pick<ChatLineLike, 'category'>>): string {
  const counts = new Map<ToolCategory, number>();
  for (const tool of tools) counts.set(tool.category ?? 'tool', (counts.get(tool.category ?? 'tool') ?? 0) + 1);
  const parts = [...counts].map(([category, count]) => `${PHRASES[category][0]} ${count} ${PHRASES[category][count === 1 ? 1 : 2]}`);
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}` : (parts[0] ?? '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return minutes ? `${minutes}m ${total % 60}s` : `${total}s`;
}
