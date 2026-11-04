import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { Project } from '@cactos-ide/shared-types';
import { STATUS_LABEL, orch, statusTone, useOrchestrator } from '../lib/orchestrator';
import { isTauriRuntime, parseAgentEvent } from '../lib/runtime';
import { openExecInChat, showExecOnCanvas } from '../lib/exec-nav';
import { agentDisplayName } from '../lib/agent-meta';
import { Badge } from './ui/Controls';

type Line = { id: string; role: string; type: string; text: string };

/**
 * Terminal da execução: log SOMENTE LEITURA da sessão do agente (histórico + eventos ao vivo) ligada à tarefa do
 * orquestrador. Não abre outro processo: o agente é o mesmo que o Chat e o Canvas acompanham.
 */
export function ExecutionLogPane({ project, taskId }: { project: Project | null; taskId: string | null }) {
  const { snapshot } = useOrchestrator(project && isTauriRuntime ? project.path : null);
  const task = snapshot?.tasks.find((item) => item.id === taskId) ?? null;
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const sessionId = task?.sessionId ?? null;

  useEffect(() => {
    if (!taskId || !isTauriRuntime) return;
    let live = true;
    orch.sessionHistory(taskId)
      .then((rows) => live && setLines(rows.filter((row) => row.content).map((row) => ({ id: row.id, role: row.role, type: row.eventType ?? '', text: row.content ?? '' }))))
      .catch((caught) => live && setError(String(caught)));
    return () => { live = false; };
  }, [taskId, sessionId, task?.status]);

  useEffect(() => {
    if (!sessionId || !isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<unknown>('agent-event', (event) => {
      const parsed = parseAgentEvent(event.payload);
      if (parsed.sessionId !== sessionId || !parsed.content) return;
      setLines((current) => [...current.slice(-999), { id: `live-${current.length}-${Date.now()}`, role: 'agent', type: parsed.eventType, text: parsed.content ?? '' }]);
    }).then((cleanup) => { if (disposed) cleanup(); else unlisten = cleanup; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [sessionId]);

  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [lines.length]);

  if (!taskId) return <section className="p-3 text-[11px] text-faint">Nenhuma execução selecionada.</section>;
  return (
    <section className="flex h-full min-h-0 flex-col p-3" aria-label="Log da execução">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <strong className="text-[12px]">{task?.title ?? 'Execução'}</strong>
        {task && <Badge tone={statusTone(task.status)}>{STATUS_LABEL[task.status]}</Badge>}
        {task?.assignee && <small className="text-faint">{agentDisplayName(task.assignee)}</small>}
        <span className="flex-1" />
        {task && <button type="button" className="chat-icon-button" onClick={() => showExecOnCanvas(task)}>Canvas</button>}
        {task?.sessionId && <button type="button" className="chat-icon-button" onClick={() => openExecInChat(task)}>Chat</button>}
        {task && (task.status === 'running' || task.status === 'blocked') && <button type="button" className="chat-icon-button" onClick={() => void orch.cancel(task.id).catch((caught) => setError(String(caught)))}>Cancelar</button>}
      </div>
      <p className="mb-1 text-[10px] text-faint">Log somente leitura da sessão do agente (mesma execução do Chat e do Canvas).</p>
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {task?.error && <p role="alert" className="cx-form-error">{task.error}</p>}
      <div ref={box} className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-lg border border-border bg-background/80 p-2 font-mono text-[11px]" data-testid="exec-log">
        {lines.length === 0 ? <span className="text-faint">Sem saída registrada ainda.</span> : lines.map((line) => <div key={line.id}><span className="text-muted-foreground">{line.role}{line.type ? ` · ${line.type}` : ''}</span><p className="whitespace-pre-wrap">{line.text}</p></div>)}
      </div>
      {task?.result && <div className="mt-2 rounded-lg border border-border p-2 text-[11px]"><strong>Resultado</strong><p className="whitespace-pre-wrap">{task.result}</p></div>}
    </section>
  );
}
