import { useEffect, useState } from 'react';
import { Brain, Check, ChevronRight, Loader2, Minimize2, TriangleAlert, Wrench } from 'lucide-react';
import { formatElapsed, toolSummary } from '../../lib/agent-timeline';
import type { ChatLineLike } from '../../lib/chat-history';
import type { MediaFile } from '../../lib/media';
import { agentDisplayName } from '../../lib/agent-meta';
import { AgentAvatar } from './AgentAvatar';
import { MediaChip } from './MediaChip';
import { MessageActions } from './MessageActions';
import { MessageContent } from './MessageContent';
import { ReplyQuote } from './ReplyQuote';
import { parseReply, type ReplyTarget } from '../../lib/chat-reply';

type Turn = { user: ChatLineLike | null; items: ChatLineLike[] };

function toTurns(lines: ChatLineLike[]): Turn[] {
  const turns: Turn[] = [];
  for (const line of lines) {
    if (line.role === 'user') turns.push({ user: line, items: [] });
    else {
      if (!turns.length) turns.push({ user: null, items: [] });
      turns[turns.length - 1].items.push(line);
    }
  }
  return turns;
}

/** Ferramentas consecutivas viram um único bloco. */
function groupTools(items: ChatLineLike[]): Array<ChatLineLike | ChatLineLike[]> {
  const groups: Array<ChatLineLike | ChatLineLike[]> = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (item.kind !== 'tool') groups.push(item);
    else if (Array.isArray(last)) last.push(item);
    else groups.push([item]);
  }
  return groups;
}

function WorkTime({ agentId, agent, since, until, running }: { agentId: string; agent: string; since: number; until: number; running: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const timed = since > 0 && (running || until > since);
  return (
    <div className="chat-worktime">
      <AgentAvatar agentId={agentId} size={22} />
      <strong className="chat-worktime-agent">{agent}</strong>
      {timed ? ` · ${running ? 'Trabalhando há' : 'Trabalhou por'} ${formatElapsed((running ? now : until) - since)}` : running ? ' · Trabalhando…' : ''}
    </div>
  );
}

function Thinking({ line }: { line: ChatLineLike }) {
  const title = line.seconds ? `Pensou por ${formatElapsed(line.seconds * 1000)}` : 'Pensou';
  const head = <><Brain size={14} aria-hidden /> {title}</>;
  if (!line.text) return <div className="chat-activity">{head}</div>;
  return (
    <details className="chat-activity-group">
      <summary className="chat-activity">{head}<ChevronRight size={13} className="chat-activity-chevron" aria-hidden /></summary>
      <p className="chat-thinking-text">{line.text}</p>
    </details>
  );
}

function Tools({ tools, running }: { tools: ChatLineLike[]; running: boolean }) {
  const active = running && tools.some((tool) => tool.status === 'running');
  const failed = tools.some((tool) => tool.status === 'error');
  return (
    <details className="chat-activity-group">
      <summary className="chat-activity">
        <Wrench size={14} aria-hidden /> {toolSummary(tools)}
        {active ? <Loader2 size={13} className="cx-spin" aria-label="em execução" /> : failed ? <TriangleAlert size={13} data-tone="danger" aria-label="com falha" /> : <Check size={13} aria-label="concluído" />}
        <ChevronRight size={13} className="chat-activity-chevron" aria-hidden />
      </summary>
      <ul className="chat-tool-list">
        {tools.map((tool) => (
          <li key={tool.id} data-status={tool.status}><span>{tool.label}</span><code title={tool.detail}>{tool.detail}</code></li>
        ))}
      </ul>
    </details>
  );
}

/** Conversa no estilo de agente: pergunta em balão, depois texto e atividades em ordem. */
export function ChatThread({ lines, agentId, running, onOpenFile, onReply, onRestore }: { lines: ChatLineLike[]; agentId: string; running: boolean; onOpenFile: (file: MediaFile) => void; onReply: (target: ReplyTarget) => void; onRestore?: (checkpointId: string) => void }) {
  const turns = toTurns(lines);
  return (
    <>
      {turns.map((turn, index) => {
        const live = running && index === turns.length - 1;
        const since = turn.user?.at;
        const answers = turn.items.filter((item) => item.role === 'agent' && !item.kind);
        const answer = answers.map((item) => item.text).join('\n\n');
        const reply = turn.user ? parseReply(turn.user.text) : null;
        const question = reply?.body ?? turn.user?.text ?? '';
        const until = turn.items.reduce((latest, item) => Math.max(latest, item.at ?? 0), 0);
        return (
          <section className="chat-turn" key={turn.user?.id ?? turn.items[0]?.id}>
            {turn.user && (
              <article className="chat-msg chat-msg--user" data-line={turn.user.id}><div className="chat-bubble">{reply && <ReplyQuote author={reply.author} text={reply.quote} />}{question}{turn.user.media?.length ? <div className="chat-bubble-media">{turn.user.media.map((file) => <MediaChip key={file.path} file={file} onOpen={onOpenFile} />)}</div> : null}</div></article>
            )}
            {turn.user && <div className="chat-actions-row chat-actions-row--user"><MessageActions text={question} at={turn.user.at} onReply={() => onReply({ lineId: turn.user!.id, author: 'você', text: question })} onRestore={onRestore && turn.user.checkpointId ? () => onRestore(turn.user!.checkpointId!) : undefined} /></div>}
            {(live || turn.items.some((item) => item.role === 'agent')) && <WorkTime agentId={agentId} agent={agentDisplayName(agentId)} since={since ?? 0} until={until} running={live} />}
            {groupTools(turn.items).map((entry) => {
              if (Array.isArray(entry)) return <Tools key={entry[0].id} tools={entry} running={live} />;
              if (entry.role === 'system') return <article key={entry.id} className="chat-msg chat-msg--system" role="status">{entry.text}</article>;
              if (entry.kind === 'thinking') return <Thinking key={entry.id} line={entry} />;
              if (entry.kind === 'compact') return <div key={entry.id} className="chat-compact" role="separator"><Minimize2 size={13} aria-hidden /> Contexto compactado{entry.tokens ? ` · ${(entry.tokens / 1000).toFixed(1)}k tokens` : ''}</div>;
              return <article key={entry.id} className="chat-msg chat-msg--agent" data-line={entry.id}><div className="chat-msg-body"><MessageContent text={entry.text} /></div></article>;
            })}
            {answer && !live && <div className="chat-actions-row"><MessageActions text={answer} at={until || undefined} onReply={() => onReply({ lineId: answers[0].id, author: agentDisplayName(agentId), text: answer })} /></div>}
          </section>
        );
      })}
    </>
  );
}
