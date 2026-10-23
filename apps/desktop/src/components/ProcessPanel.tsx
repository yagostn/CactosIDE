import { useEffect, useState } from 'react';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { Play, RefreshCw, Square } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';
import { isTauriRuntime, listProcesses, startProcess, stopProcess, type ProcessRecord } from '../lib/runtime';

type ProcessOutput = { processId: string; stream: string; data: string };

function processStatusLabel(status: string): string {
  return { running: 'executando', exited: 'encerrado', terminated: 'interrompido', interrupted: 'interrompido' }[status] ?? status;
}

export function ProcessPanel({ project }: { project: Project | null }) {
  const [processes, setProcesses] = useState<ProcessRecord[]>([]);
  const [command, setCommand] = useState('pnpm dev');
  const [logs, setLogs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const refresh = async () => {
    if (!project) return;
    try { setProcesses(await listProcesses(project.path)); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível consultar os processos.'); }
  };

  useEffect(() => { setProcesses([]); setLogs({}); setError(''); void refresh(); }, [project?.id]);
  useEffect(() => {
    if (!project || !isTauriRuntime) return;
    let disposed = false;
    let unlistenOutput: UnlistenFn | undefined;
    let unlistenExit: UnlistenFn | undefined;
    void Promise.all([
      listen<ProcessOutput>('process-output', (event) => { if (!disposed) setLogs((current) => ({ ...current, [event.payload.processId]: `${(current[event.payload.processId] ?? '').slice(-7999)}${event.payload.data}` })); }),
      listen<{ processId: string }>('process-exit', () => { if (!disposed) void refresh(); }),
    ]).then(([output, exit]) => { if (disposed) { output(); exit(); } else { unlistenOutput = output; unlistenExit = exit; } }).catch(() => undefined);
    return () => { disposed = true; unlistenOutput?.(); unlistenExit?.(); };
  }, [project?.id]);

  useEffect(() => {
    if (!project) return;
    const timer = window.setInterval(() => { void refresh(); }, 2000);
    return () => window.clearInterval(timer);
  }, [project?.id]);

  const run = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || !command.trim()) return;
    setLoading(true); setError('');
    try { await startProcess(project.path, command); setCommand(''); await refresh(); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível iniciar o processo.'); } finally { setLoading(false); }
  };

  const stop = async (processId: string) => {
    if (!project) return;
    setLoading(true); setError('');
    try { await stopProcess(project.path, processId); await refresh(); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível interromper o processo.'); } finally { setLoading(false); }
  };

  if (!project) return <div className="empty-panel">Adicione um projeto para gerenciar processos.</div>;
  return <section className="process-panel">
    <form className="process-form" onSubmit={run}><input value={command} onChange={(event) => setCommand(event.target.value)} placeholder="pnpm dev" aria-label="Comando do processo" /><button className="primary-button" disabled={loading || !command.trim()}><Play size={13} />Iniciar</button><button type="button" className="icon-button" onClick={() => void refresh()} title="Atualizar"><RefreshCw size={14} /></button></form>
    {error && <p className="form-error process-error">{error}</p>}
    <div className="process-list">{processes.map((process) => <details className="process-item" key={process.id} open={process.status === 'running'}><summary><span className={`status-dot ${process.status === 'running' ? 'green' : 'amber'}`} /><span className="process-command" title={process.command}>{process.command}</span><span className="process-status">{processStatusLabel(process.status)}</span>{process.status === 'running' && <button type="button" className="icon-button process-stop" onClick={(event) => { event.preventDefault(); void stop(process.id); }} title="Interromper processo" disabled={loading}><Square size={13} /></button>}</summary><div className="process-meta">{process.detectedPort ? <span>porta {process.detectedPort}</span> : <span>porta não detectada</span>}<span>PID {process.pid ?? '—'}</span></div><pre className="process-log">{logs[process.id] ?? 'Aguardando saída…'}</pre></details>)}{processes.length === 0 && <p className="empty-panel">Nenhum processo registrado.</p>}</div>
  </section>;
}
