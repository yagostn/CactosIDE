import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { AgentEvent, Project } from '@cactos-ide/shared-types';
import { isTauriRuntime, parseAgentEvent } from '../lib/runtime';

export function LogsPane({ project }: { project: Project | null }) {
  const [events, setEvents] = useState<AgentEvent[]>([]);

  useEffect(() => {
    setEvents([]);
    if (!isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<unknown>('agent-event', (event) => {
      const parsed = parseAgentEvent(event.payload);
      setEvents((current) => [...current.slice(-199), parsed]);
    }).then((cleanup) => { if (disposed) cleanup(); else unlisten = cleanup; });
    return () => { disposed = true; unlisten?.(); };
  }, [project?.path]);

  return (
    <section className="flex h-full min-h-0 flex-col p-3">
      <div className="ide-label mb-2">Eventos dos agentes · {project?.name ?? 'sem projeto'}</div>
      {events.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border px-5 text-center text-[11px] text-faint">
          Os eventos reais das sessões aparecerão aqui quando um agente estiver em execução.
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-background/80 p-2 font-mono text-[10.5px]">
          {events.map((event, index) => <article key={`${event.sessionId}-${index}`} className="border-b border-border/60 pb-1.5 last:border-0"><div className="text-muted-foreground">{event.eventType} <span className="text-faint">· {event.sessionId.slice(0, 8)}</span></div>{event.content && <p className="mt-0.5 whitespace-pre-wrap text-faint">{event.content}</p>}</article>)}
        </div>
      )}
    </section>
  );
}
