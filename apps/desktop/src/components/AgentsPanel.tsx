import { useCallback, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Bot, CheckCircle2, CircleOff, RefreshCw, Send, Square } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';
import { detectAgents, isTauriRuntime, listAgentSessions, parseAgentEvent, resumeAgentSession, startAgentSession, stopAgentSession, type AgentAdapterInfo, type AgentEvent, type AgentSessionRecord } from '../lib/runtime';

export function AgentsPanel({ project }: { project: Project | null }) {
  const [agents, setAgents] = useState<AgentAdapterInfo[]>([]);
  const [sessions, setSessions] = useState<AgentSessionRecord[]>([]);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [prompt, setPrompt] = useState('Analise a estrutura deste projeto e descreva os próximos riscos técnicos.');
  const [starting, setStarting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setAgents(await detectAgents());
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível detectar os agentes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  const refreshSessions = useCallback(async () => {
    if (!project) { setSessions([]); return; }
    try { setSessions(await listAgentSessions(project.path)); } catch { setSessions([]); }
  }, [project]);
  useEffect(() => { void refreshSessions(); }, [refreshSessions]);
  useEffect(() => {
    if (!isTauriRuntime) return;
    let unlistenEvent: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    void listen<unknown>('agent-event', (event) => {
      const parsed = parseAgentEvent(event.payload);
      setEvents((current) => [...current.slice(-39), parsed]);
    }).then((unlisten) => { unlistenEvent = unlisten; });
    void listen<{ sessionId: string }>('agent-session-exit', () => { void refreshSessions(); }).then((unlisten) => { unlistenExit = unlisten; });
    return () => { unlistenEvent?.(); unlistenExit?.(); };
  }, [refreshSessions]);
  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || !prompt.trim()) return;
    setStarting(true);
    setError('');
    try { await startAgentSession(project.path, prompt); setPrompt(''); await refreshSessions(); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível iniciar a sessão.'); } finally { setStarting(false); }
  };
  const stop = async (session: AgentSessionRecord) => {
    if (!project) return;
    try { await stopAgentSession(project.path, session.id); await refreshSessions(); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível interromper a sessão.'); }
  };
  const resume = async (session: AgentSessionRecord) => {
    if (!project) return;
    const nextPrompt = prompt.trim() || 'Continue a análise anterior e informe o próximo passo verificável.';
    setStarting(true);
    setError('');
    try { await resumeAgentSession(project.path, session.id, nextPrompt); await refreshSessions(); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível retomar a sessão.'); } finally { setStarting(false); }
  };
  const codex = agents.find((agent) => agent.id === 'codex');

  return <section className="agents-panel">
    <div className="agents-toolbar"><span className="muted-text">Adaptadores locais</span><button className="icon-button" onClick={() => void refresh()} disabled={loading} title="Atualizar detecção" aria-label="Atualizar detecção"><RefreshCw size={14} className={loading ? 'spin' : ''} /></button></div>
    {error && <p className="form-error agents-error">{error}</p>}
    <form className="agent-prompt-form" onSubmit={start}><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={3} placeholder="Mensagem para o Codex" aria-label="Mensagem para o Codex" /><div><span className="agent-sandbox-note">Codex · somente leitura</span><button className="primary-button" disabled={starting || !project || !codex?.installed || !prompt.trim()}><Send size={13} />{starting ? 'Iniciando…' : 'Iniciar sessão'}</button></div></form>
    {sessions.length > 0 && <div className="agent-sessions"><div className="section-label"><span>SESSÕES</span></div>{sessions.map((session) => <article className="agent-session" key={session.id}><span className={`status-dot ${session.status === 'running' ? 'green' : 'amber'}`} /><div><strong>{session.agentId}</strong><span>{session.status} · {session.sandbox}</span></div>{session.status === 'running' ? <button className="icon-button" onClick={() => void stop(session)} title="Interromper sessão" aria-label="Interromper sessão"><Square size={13} /></button> : session.externalSessionId && <button className="secondary-button agent-resume" onClick={() => void resume(session)} disabled={starting}>Retomar</button>}</article>)}</div>}
    {events.length > 0 && <div className="agent-events"><div className="section-label"><span>EVENTOS RECENTES</span></div><div className="agent-event-list">{events.slice(-8).map((event, index) => <div className="agent-event" key={`${event.sessionId}-${index}`}><span>{event.eventType}</span><p>{event.content ?? 'Evento estruturado recebido.'}</p></div>)}</div></div>}
    {loading && agents.length === 0 ? <p className="empty-panel">Detectando CLIs instalados…</p> : <div className="agent-list">{agents.map((agent) => <article className="agent-adapter" key={agent.id}>
      <header><span className={`agent-provider-icon ${agent.provider}`}><Bot size={15} /></span><div><strong>{agent.displayName}</strong><span>{agent.executable}{agent.version ? ` · ${agent.version}` : ''}</span></div>{agent.installed ? <CheckCircle2 className="agent-installed" size={15} /> : <CircleOff className="agent-missing" size={15} />}</header>
      <p>{agent.installed ? 'CLI detectado. Sessões headless usarão o protocolo declarado.' : 'CLI não encontrado neste computador.'}</p>
      <footer><span>{agent.protocol}</span><span>{agent.capabilities.length} capacidades</span></footer>
    </article>)}</div>}
  </section>;
}
