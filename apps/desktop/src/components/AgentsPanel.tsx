import { useCallback, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Bot, CheckCircle2, CircleOff, MessageSquare, RefreshCw, Send, Square } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { detectAgents, detectRemoteAgents, dispatchAgentMessage, getPermissionPolicy, isTauriRuntime, listAgentMessages, listAgentSessions, listApprovals, parseAgentEvent, resolveApproval, resumeAgentSession, runtimeErrorMessage, sendAgentMessage, setPermissionProfile, setPermissionScope, startAgentSession, stopAgentSession, type AgentAdapterInfo, type AgentEvent, type AgentSessionRecord, type ApprovalRecord, type MessageBusRecord, type PermissionPolicy } from '../lib/runtime';

export function AgentsPanel({ project }: { project: Project | null }) {
  const [agents, setAgents] = useState<AgentAdapterInfo[]>([]);
  const [sessions, setSessions] = useState<AgentSessionRecord[]>([]);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [agentId, setAgentId] = useState<'codex' | 'claude' | 'gemini'>('codex');
  const [prompt, setPrompt] = useState('Analise a estrutura deste projeto e descreva os próximos riscos técnicos.');
  const [starting, setStarting] = useState(false);
  const [sandbox, setSandbox] = useState<'read-only' | 'workspace-write'>('read-only');
  const [approvalId, setApprovalId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const remoteProject = project?.path.startsWith('ssh://') ?? false;
  const [policy, setPolicy] = useState<PermissionPolicy | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [messages, setMessages] = useState<MessageBusRecord[]>([]);
  const [recipientSessionId, setRecipientSessionId] = useState('');
  const [messageText, setMessageText] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setAgents(await (project?.path.startsWith('ssh://') ? detectRemoteAgents(project.path) : detectAgents(project?.path)));
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível detectar os agentes.');
    } finally {
      setLoading(false);
    }
  }, [project]);

  useEffect(() => { void refresh(); }, [refresh]);
  const refreshSessions = useCallback(async () => {
    if (!project) { setSessions([]); return; }
    try { setSessions(await listAgentSessions(project.path)); } catch { setSessions([]); }
  }, [project]);
  useEffect(() => { void refreshSessions(); }, [refreshSessions]);
  const refreshPermissions = useCallback(async () => {
    if (!project) { setPolicy(null); setApprovals([]); return; }
    try {
      const [nextPolicy, nextApprovals] = await Promise.all([getPermissionPolicy(project.path), listApprovals(project.path)]);
      setPolicy(nextPolicy);
      setApprovals(nextApprovals);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível carregar as permissões.');
    }
  }, [project]);
  useEffect(() => { void refreshPermissions(); }, [refreshPermissions]);
  const refreshMessages = useCallback(async () => {
    if (!project) { setMessages([]); return; }
    try { setMessages(await listAgentMessages(project.path)); } catch { setMessages([]); }
  }, [project]);
  useEffect(() => { void refreshMessages(); }, [refreshMessages]);
  useEffect(() => {
    if (!isTauriRuntime) return;
    let unlistenEvent: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    let unlistenApproval: (() => void) | undefined;
    void listen<unknown>('agent-event', (event) => {
      const parsed = parseAgentEvent(event.payload);
      setEvents((current) => [...current.slice(-39), parsed]);
    }).then((unlisten) => { unlistenEvent = unlisten; });
    void listen<{ sessionId: string }>('agent-session-exit', () => { void Promise.all([refreshSessions(), refreshMessages(), refreshPermissions()]); }).then((unlisten) => { unlistenExit = unlisten; });
    void listen('approval-requested', () => { void refreshPermissions(); }).then((unlisten) => { unlistenApproval = unlisten; });
    return () => { unlistenEvent?.(); unlistenExit?.(); unlistenApproval?.(); };
  }, [refreshMessages, refreshPermissions, refreshSessions]);
  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || !prompt.trim()) return;
    setStarting(true);
    setError('');
    try { await startAgentSession(project.path, agentId, prompt, sandbox, approvalId); setPrompt(''); setApprovalId(null); await Promise.all([refreshSessions(), refreshPermissions()]); } catch (caught: unknown) { setError(runtimeErrorMessage(caught, 'Não foi possível iniciar a sessão.')); await refreshPermissions(); } finally { setStarting(false); }
  };
  const stop = async (session: AgentSessionRecord) => {
    if (!project) return;
    try { await stopAgentSession(project.path, session.id); await refreshSessions(); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível interromper a sessão.'); }
  };
  const resume = async (session: AgentSessionRecord) => {
    if (!project) return;
    const nextPrompt = prompt.trim();
    if (!nextPrompt) {
      setError('Digite uma instrução explícita antes de retomar a sessão.');
      return;
    }
    setStarting(true);
    setError('');
    try { await resumeAgentSession(project.path, session.id, nextPrompt, session.sandbox as 'read-only' | 'workspace-write', approvalId); setPrompt(''); setApprovalId(null); await refreshSessions(); } catch (caught: unknown) { setError(runtimeErrorMessage(caught, 'Não foi possível retomar a sessão.')); } finally { setStarting(false); }
  };
  const changeProfile = async (profile: PermissionPolicy['profile']) => {
    if (!project) return;
    try { setPolicy(await setPermissionProfile(project.path, profile)); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível alterar o perfil.'); }
  };
  const changeWriteScope = async (enabled: boolean) => {
    if (!project) return;
    try { setPolicy(await setPermissionScope(project.path, 'workspace-write', enabled)); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível alterar o escopo.'); }
  };
  const decide = async (approval: ApprovalRecord, decision: 'approved' | 'denied') => {
    try {
      await resolveApproval(approval.id, decision);
      if (approval.action === 'agent.workspace-write' && decision === 'approved') {
        setSandbox('workspace-write');
        setApprovalId(approval.id);
        setError('Aprovação registrada. Inicie novamente a sessão para aplicar o escopo.');
      } else if (approval.action.startsWith('claude.tool.')) {
        setError(decision === 'approved' ? 'Ferramenta liberada para esta chamada do Claude.' : 'Ferramenta negada para esta chamada do Claude.');
      }
      await refreshPermissions();
    } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível registrar a decisão.'); }
  };
  const sendMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || !recipientSessionId || !messageText.trim()) return;
    try {
      await sendAgentMessage(project.path, null, recipientSessionId, 'MESSAGE', { text: messageText.trim() });
      setMessageText('');
      await refreshMessages();
    } catch (caught: unknown) {
      setError(runtimeErrorMessage(caught, 'Não foi possível enfileirar a mensagem.'));
    }
  };
  const dispatchMessage = async (message: MessageBusRecord) => {
    if (!project) return;
    try { await dispatchAgentMessage(project.path, message.id); await Promise.all([refreshMessages(), refreshSessions()]); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Não foi possível despachar a mensagem.'); await refreshMessages(); }
  };
  const selectedAgent = agents.find((agent) => agent.id === agentId);
  const scopes = (() => { try { return JSON.parse(policy?.scopes ?? '[]') as unknown; } catch { return []; } })();
  const writeAuthorized = Array.isArray(scopes) && scopes.includes('workspace-write');

  return <section className="agents-panel">
    <div className="agents-toolbar"><span className="muted-text">{remoteProject ? 'Adaptadores remotos via SSH' : 'Adaptadores locais'}</span><button className="icon-button" onClick={() => void refresh()} disabled={loading} title="Atualizar detecção" aria-label="Atualizar detecção"><RefreshCw size={14} className={loading ? 'spin' : ''} /></button></div>
    {remoteProject && <p className="permission-help">Detecção e execução ocorrem no host remoto; prompts e arquivos permanecem no transporte SSH e não são enviados ao backend Cactos.</p>}
    {error && <p className="form-error agents-error">{error}</p>}
    <section className="permission-panel"><div className="section-label"><span>PERMISSÕES</span></div><div className="permission-row"><label htmlFor="permission-profile">Perfil</label><select id="permission-profile" value={policy?.profile ?? 'balanced'} onChange={(event) => void changeProfile(event.target.value as PermissionPolicy['profile'])}><option value="supervised">Supervisionado</option><option value="balanced">Equilibrado</option><option value="controlled">Autônomo controlado</option></select></div><label className="permission-scope"><input type="checkbox" checked={writeAuthorized} disabled={!policy || policy.profile !== 'controlled'} onChange={(event) => void changeWriteScope(event.target.checked)} /> <span>Permitir escrita no workspace</span></label><p className="permission-help">Leitura é permitida. Escrita exige aprovação ou escopo controlado explícito.</p>{approvals.filter((approval) => approval.status === 'pending').map((approval) => <div className="approval-card" key={approval.id}><strong>Aprovação pendente</strong><span>{approval.reason}</span><div><button className="secondary-button" onClick={() => void decide(approval, 'denied')}>Negar</button><button className="primary-button" onClick={() => void decide(approval, 'approved')}>Aprovar</button></div></div>)}</section>
    <form className="agent-prompt-form" onSubmit={start}><select className="agent-sandbox-select" value={agentId} onChange={(event) => { const next = event.target.value as 'codex' | 'claude' | 'gemini'; setAgentId(next); if (next === 'gemini' && sandbox === 'workspace-write') setSandbox('read-only'); setApprovalId(null); }} aria-label="Agente">{agents.filter((agent) => agent.id === 'codex' || agent.id === 'claude' || agent.id === 'gemini').map((agent) => <option value={agent.id} disabled={!agent.installed} key={agent.id}>{agent.displayName}{agent.installed ? '' : ' (indisponível)'}</option>)}</select><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={3} placeholder={`Mensagem para ${selectedAgent?.displayName ?? 'o agente'}`} aria-label={`Mensagem para ${selectedAgent?.displayName ?? 'o agente'}`} /><div><select className="agent-sandbox-select" value={sandbox} onChange={(event) => { setSandbox(event.target.value as 'read-only' | 'workspace-write'); setApprovalId(null); }} aria-label="Modo de sandbox"><option value="read-only">Somente leitura</option><option value="workspace-write" disabled={agentId === 'gemini'}>Escrita no workspace</option></select><button className="primary-button" disabled={starting || !project || !selectedAgent?.installed || !prompt.trim()}><Send size={13} />{starting ? 'Iniciando…' : 'Iniciar sessão'}</button></div></form>
    <section className="agent-collaboration"><div className="section-label"><span>COLABORAÇÃO</span></div><form className="agent-message-form" onSubmit={(event) => void sendMessage(event)}><div className="agent-message-heading"><MessageSquare size={14} /><span>Mensagem tipada para uma sessão ativa</span></div><select value={recipientSessionId} onChange={(event) => setRecipientSessionId(event.target.value)} aria-label="Sessão destinatária"><option value="">Selecionar destinatário</option>{sessions.filter((session) => session.status === 'running').map((session) => <option value={session.id} key={session.id}>{session.agentId} · {session.id.slice(0, 8)}</option>)}</select><textarea value={messageText} onChange={(event) => setMessageText(event.target.value)} rows={2} placeholder="Delegue uma tarefa ou peça uma revisão" aria-label="Mensagem entre agentes" /><button className="secondary-button" disabled={!project || !recipientSessionId || !messageText.trim()}><Send size={13} />Enfileirar mensagem</button></form><p className="permission-help">A fila só despacha para o Codex quando a sessão anterior terminou e possui identificador retomável.</p>{messages.length > 0 && <div className="agent-message-list">{messages.slice(-8).map((message) => <article className="agent-message" key={message.id}><div><strong>{message.messageType}</strong><span>{message.status}</span></div><p>{message.payload}</p><small>{message.senderId ? `de ${message.senderId.slice(0, 8)}` : 'do usuário'}{message.recipientId ? ` · para ${message.recipientId.slice(0, 8)}` : ''}</small>{message.status === 'queued' && message.recipientId && <button className="secondary-button" onClick={() => void dispatchMessage(message)}>Despachar Codex</button>}</article>)}</div>}</section>
    {sessions.length > 0 && <div className="agent-sessions"><div className="section-label"><span>SESSÕES</span></div>{sessions.map((session) => <article className="agent-session" key={session.id}><span className={`status-dot ${session.status === 'running' ? 'green' : 'amber'}`} /><div><strong>{session.agentId}</strong><span>{session.status} · {session.sandbox}</span></div>{session.status === 'running' ? <button className="icon-button" onClick={() => void stop(session)} title="Interromper sessão" aria-label="Interromper sessão"><Square size={13} /></button> : session.externalSessionId && <button className="secondary-button agent-resume" onClick={() => void resume(session)} disabled={starting}>Retomar</button>}</article>)}</div>}
    {events.length > 0 && <div className="agent-events"><div className="section-label"><span>EVENTOS RECENTES</span></div><div className="agent-event-list">{events.slice(-8).map((event, index) => <div className="agent-event" key={`${event.sessionId}-${index}`}><span>{event.eventType}</span><p>{event.content ?? 'Evento estruturado recebido.'}</p></div>)}</div></div>}
    {loading && agents.length === 0 ? <p className="empty-panel">Detectando CLIs instalados…</p> : <div className="agent-list">{agents.map((agent) => <article className="agent-adapter" key={agent.id}>
      <header><span className={`agent-provider-icon ${agent.provider}`}><Bot size={15} /></span><div><strong>{agent.displayName}</strong><span>{agent.executable}{agent.version ? ` · ${agent.version}` : ''}</span></div>{agent.installed ? <CheckCircle2 className="agent-installed" size={15} /> : <CircleOff className="agent-missing" size={15} />}</header>
      <p>{agent.installed ? 'CLI detectado. Sessões headless usarão o protocolo declarado.' : 'CLI não encontrado neste computador.'}</p>
      <footer><span>{agent.protocol}</span><span>{agent.capabilities.length} capacidades</span></footer>
    </article>)}</div>}
  </section>;
}
