import { describe, expect, it } from 'vitest';
import { appendAgentEvent, toolSummary, type TimelineEvent } from './agent-timeline';
import { mergeHistoryLines, type ChatLineLike } from './chat-history';

let seq = 0;
const ev = (raw: Record<string, unknown>, content: string | null = null, at = 1000 * ++seq): TimelineEvent => ({ id: `e${++seq}`, eventType: String(raw.type), content, raw, at });
const run = (events: TimelineEvent[], start: ChatLineLike[] = [{ id: 'u', role: 'user', text: 'Teste', at: 0 }]) => events.reduce(appendAgentEvent, start);
const text = (value: string) => ev({ type: 'assistant', message: { content: [{ type: 'text', text: value }] } }, value);

describe('linha do tempo do agente', () => {
  it('não duplica a resposta repetida no result do Claude, em qualquer ordem', () => {
    const result = () => ev({ type: 'result', result: 'Tudo certo.' }, 'Tudo certo.');
    expect(run([text('Tudo certo.'), result()]).filter((line) => line.role === 'agent')).toHaveLength(1);
    expect(run([result(), text('Tudo certo.')]).filter((line) => line.role === 'agent')).toHaveLength(1);
    expect(run([result()]).at(-1)?.text).toBe('Tudo certo.');
  });

  it('agrupa ferramentas e atualiza o estado pelo resultado', () => {
    const lines = run([
      ev({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hm', signature: 's1' }] } }),
      ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } }),
      ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a' }] } }),
      ev({ type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'pwd' } }),
      ev({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: 'pwd', exit_code: 1 } }),
    ]);
    expect(lines.map((line) => line.kind ?? line.role)).toEqual(['user', 'thinking', 'tool', 'tool']);
    expect(lines[2].status).toBe('done');
    expect(lines[3].status).toBe('error');
    expect(toolSummary([{ category: 'command' }, { category: 'command' }, { category: 'read' }])).toBe('Executou 2 comandos e leu 1 arquivo');
  });

  it('histórico somado ao ao vivo não repete atividades', () => {
    const lines = run([ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't9', name: 'Read', input: { file_path: 'a.ts' } }] } }), text('Pronto.')]);
    expect(mergeHistoryLines(lines, lines.slice(1))).toHaveLength(lines.length);
  });

  it('o mesmo evento com ids diferentes (histórico x ao vivo) não duplica', () => {
    const raws: Array<Record<string, unknown>> = [
      { type: 'item.completed', item: { id: 'i0', type: 'reasoning', text: 'pensando' } },
      { type: 'assistant', message: { id: 'm1', content: [{ type: 'thinking', thinking: 'sem assinatura' }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } },
      { type: 'system', subtype: 'compact_boundary', compact_metadata: { pre_tokens: 10 } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Fim.' }] } },
      { type: 'result', result: 'Fim.' },
    ];
    const build = (prefix: string) => run(raws.map((raw, index) => ({ id: `${prefix}-${index}`, eventType: String(raw.type), content: raw.type === 'result' ? 'Fim.' : null, raw, at: index + 1 })));
    const history = build('history');
    expect(mergeHistoryLines(history, build('live').slice(1))).toHaveLength(history.length);
  });
});
