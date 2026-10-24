import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Bot, History, Mic, Paperclip, Plus, Send, SlidersHorizontal, Square } from 'lucide-react';
import type { AgentAdapterInfo, AgentEvent, AgentSessionRecord, Project, Workspace } from '@cactos-ide/shared-types';
import { detectAgents, isTauriRuntime, listAgentSessions, parseAgentEvent, resumeAgentSession, runtimeErrorMessage, startAgentSession } from '../lib/runtime';

type ChatWorkspaceProps = { project: Project | null; workspace: Workspace | null; initialProvider?: 'codex' | 'claude' | 'gemini'; initialPrompt?: string };
type ChatLine = { id: string; role: 'user' | 'agent' | 'system'; text: string };

const AGENT_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI' };
const AGENT_LOGOS: Record<string, string> = { claude: '/logos/claude-ai-icon.svg', codex: '/logos/openai_dark.svg', gemini: '/logos/gemini.svg' };
const agentName = (id: string) => AGENT_NAMES[id] ?? id;
const agentStatusLabel = (status: string) => status === 'running' ? 'Executando' : status === 'waiting' || status === 'pending' ? 'Aguardando' : status === 'error' || status === 'failed' ? 'Erro' : status === 'ended' || status === 'stopped' ? 'Encerrado' : 'Ocioso';

export function ChatWorkspace({ project, workspace, initialProvider, initialPrompt }: ChatWorkspaceProps) {
  const [sessions, setSessions] = useState<AgentSessionRecord[]>([]);
  const [adapters, setAdapters] = useState<AgentAdapterInfo[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [provider, setProvider] = useState<'codex' | 'claude' | 'gemini'>(initialProvider ?? 'claude');
  const [prompt, setPrompt] = useState(initialPrompt ?? '');
  const [linesBySession, setLinesBySession] = useState<Record<string, ChatLine[]>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [sandbox, setSandbox] = useState<'read-only' | 'workspace-write'>('read-only');
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  const refresh = useCallback(async () => {
    if (!project || !isTauriRuntime) { setSessions([]); setAdapters([]); return; }
    try {
      const [nextSessions, nextAdapters] = await Promise.all([listAgentSessions(project.path), detectAgents()]);
      setSessions(nextSessions); setAdapters(nextAdapters);
      if (!selectedSessionId && nextSessions[0]) { setSelectedSessionId(nextSessions[0].id); setProvider(nextSessions[0].agentId as 'codex' | 'claude' | 'gemini'); }
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível carregar as sessões.')); }
  }, [project, selectedSessionId]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { setSelectedSessionId(null); setLinesBySession({}); setHistoryOpen(false); }, [project?.id]);
  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false; let unlisten: (() => void) | undefined;
    void listen<unknown>('agent-event', (event) => {
      const parsed: AgentEvent = parseAgentEvent(event.payload); const text = parsed.content?.trim(); if (!text) return;
      setLinesBySession((current) => ({ ...current, [parsed.sessionId]: [...(current[parsed.sessionId] ?? []), { id: `${parsed.sessionId}-${Date.now()}-${Math.random()}`, role: 'agent', text }] }));
    }).then((cleanup) => { if (disposed) cleanup(); else unlisten = cleanup; });
    return () => { disposed = true; unlisten?.(); };
  }, []);
  useEffect(() => () => { mediaRecorderRef.current?.stop(); mediaStreamRef.current?.getTracks().forEach((track) => track.stop()); }, []);

  const selectedSession = useMemo(() => sessions.find((session) => session.id === selectedSessionId) ?? null, [sessions, selectedSessionId]);
  const chatLines = selectedSessionId ? linesBySession[selectedSessionId] ?? [] : [];
  const selectedAdapter = adapters.find((agent) => agent.id === provider);
  const availableAdapters = adapters.filter((agent) => agent.installed);

  const chooseSession = (session: AgentSessionRecord) => { setSelectedSessionId(session.id); setProvider(session.agentId as 'codex' | 'claude' | 'gemini'); setHistoryOpen(false); };
  const newConversation = () => { setSelectedSessionId(null); setPrompt(''); setError(''); setHistoryOpen(false); };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); const text = prompt.trim(); if (!text || !project || !isTauriRuntime || busy) return;
    setBusy(true); setError(''); const tempId = selectedSessionId ?? `pending-${Date.now()}`;
    setLinesBySession((current) => ({ ...current, [tempId]: [...(current[tempId] ?? []), { id: `user-${Date.now()}`, role: 'user', text }] })); setPrompt('');
    try {
      const session = selectedSession?.externalSessionId && selectedSession.status !== 'running' ? await resumeAgentSession(project.path, selectedSession.id, text, selectedSession.sandbox as 'read-only' | 'workspace-write') : await startAgentSession(project.path, provider, text, sandbox);
      if (tempId !== session.id) setLinesBySession((current) => { const pending = current[tempId] ?? []; const rest = { ...current }; delete rest[tempId]; return { ...rest, [session.id]: [...(rest[session.id] ?? []), ...pending] }; });
      setSelectedSessionId(session.id); setProvider(session.agentId as 'codex' | 'claude' | 'gemini'); await refresh();
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível iniciar a sessão do agente.')); } finally { setBusy(false); }
  };

  const startVoiceCapture = async () => {
    if (isRecording) { mediaRecorderRef.current?.stop(); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { setError('Captura de voz indisponível neste ambiente. Configure um motor de áudio compatível com a IDE.'); return; }
    try {
      setError(''); const stream = await navigator.mediaDevices.getUserMedia({ audio: true }); const recorder = new MediaRecorder(stream);
      mediaStreamRef.current = stream; mediaRecorderRef.current = recorder;
      recorder.onstop = () => { stream.getTracks().forEach((track) => track.stop()); mediaStreamRef.current = null; mediaRecorderRef.current = null; setIsRecording(false); setError('Áudio capturado localmente. Nenhum motor de transcrição está configurado nesta instalação.'); };
      recorder.start(); setIsRecording(true);
    } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível acessar o microfone.')); }
  };
  const cancelVoiceCapture = () => { const recorder = mediaRecorderRef.current; if (!recorder) return; recorder.onstop = () => { mediaStreamRef.current?.getTracks().forEach((track) => track.stop()); mediaStreamRef.current = null; mediaRecorderRef.current = null; setIsRecording(false); }; recorder.stop(); };

  return (
    <main className="cactos-chat-workspace flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
      <section className="chat-conversation-main relative flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="relative flex h-10 shrink-0 items-center gap-2 border-b border-border px-4">
          <div className="min-w-0"><strong className="block truncate text-[12px] font-medium">{selectedSession ? agentName(selectedSession.agentId) : agentName(provider)}</strong><span className="block truncate text-[10px] text-faint">{workspace?.name ?? 'Workspace'}{selectedAdapter?.version ? ` · ${selectedAdapter.version}` : ''}</span></div>
          <div className="ml-auto flex items-center gap-1">
            <button type="button" onClick={() => setHistoryOpen((open) => !open)} aria-label="Histórico de conversas" title="Histórico de conversas" className={`flex size-7 items-center justify-center rounded-md ${historyOpen ? 'bg-hover text-foreground' : 'text-muted-foreground hover:bg-hover hover:text-foreground'}`}><History className="size-3.5" /></button>
            <button type="button" onClick={newConversation} aria-label="Nova conversa" title="Nova conversa" className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"><Plus className="size-3.5" /></button>
          </div>
          {historyOpen && <div className="chat-history-popover absolute right-4 top-9 z-30 w-72 rounded-lg border border-border bg-surface p-2 shadow-xl"><div className="flex items-center justify-between px-2 py-1.5"><span className="text-[11px] font-medium text-foreground">Conversas recentes</span><button type="button" onClick={newConversation} className="text-[10px] text-primary hover:underline">Nova conversa</button></div><div className="max-h-64 overflow-y-auto">{sessions.length === 0 ? <p className="px-2 py-4 text-[11px] text-faint">Nenhuma conversa neste projeto.</p> : sessions.map((session) => <button key={session.id} type="button" onClick={() => chooseSession(session)} className={`mb-0.5 flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-hover ${selectedSessionId === session.id ? 'bg-hover' : ''}`}><span className={`size-1.5 shrink-0 rounded-full ${session.status === 'running' ? 'bg-ok' : session.status === 'error' ? 'bg-err' : 'bg-faint'}`} /><span className="min-w-0 flex-1 truncate text-[11px] text-foreground">{agentName(session.agentId)} · {session.id.slice(0, 6)}</span><span className="shrink-0 text-[10px] text-faint">{agentStatusLabel(session.status)}</span></button>)}</div></div>}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {chatLines.length === 0 ? <div className="flex h-full flex-col items-center justify-center text-center"><div className="mb-3 flex size-10 items-center justify-center rounded-xl border border-border bg-surface"><Bot className="size-5 text-muted-foreground" /></div><h1 className="text-[18px] font-medium tracking-tight">O que vamos construir?</h1><p className="mt-1 max-w-sm text-[12px] text-muted-foreground">Converse com seus agentes de IA e desenvolva diretamente no seu projeto.</p>{!isTauriRuntime && <p className="mt-2 text-[10px] text-faint">Sessões reais ficam disponíveis na janela Cactos IDE.</p>}</div> : <div className="mx-auto flex max-w-3xl flex-col gap-4">{chatLines.map((line) => <article key={line.id} className={`flex gap-2.5 ${line.role === 'user' ? 'justify-end' : ''}`}>{line.role !== 'user' && <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface"><Bot className="size-3.5" /></span>}<div className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-[12px] leading-relaxed ${line.role === 'user' ? 'bg-hover text-foreground' : 'bg-surface text-foreground'}`}>{line.text}</div></article>)}{busy && <div className="text-[11px] text-faint">Iniciando sessão…</div>}</div>}
        </div>

        {error && <p className="mx-4 mb-2 rounded-md border border-err/40 bg-err/10 px-2 py-1.5 text-[11px] text-err">{error}</p>}
        <form onSubmit={(event) => void submit(event)} className="chat-composer mx-auto mb-3 w-[min(100%-24px,680px)] rounded-xl border border-border bg-surface p-2 shadow-lg">
          <div className="chat-agent-strip mb-1.5 flex min-w-0 items-center gap-1.5 overflow-x-auto"><span className="mr-1 shrink-0 text-[10px] text-faint">Agente</span>{availableAdapters.length === 0 ? <span className="text-[10px] text-faint">Nenhum agente instalado foi detectado</span> : availableAdapters.map((agent) => <button key={agent.id} type="button" onClick={() => { setProvider(agent.id as typeof provider); setSelectedSessionId(null); setError(''); }} aria-pressed={provider === agent.id && !selectedSessionId} title={`${agent.displayName}${agent.version ? ` · ${agent.version}` : ''}`} className={`flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[10px] ${provider === agent.id && !selectedSessionId ? 'border-primary/60 bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-hover hover:text-foreground'}`}>{AGENT_LOGOS[agent.id] ? <img src={AGENT_LOGOS[agent.id]} alt="" className="size-3.5 object-contain" /> : <Bot className="size-3.5" />}{agent.displayName}</button>)}</div>
          <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(event as unknown as React.FormEvent); } }} aria-label="Mensagem" placeholder="Pergunte qualquer coisa, @mencione arquivos ou / para comandos" rows={2} className="w-full resize-none bg-transparent px-1 py-1 text-[12px] leading-relaxed text-foreground outline-none placeholder:text-faint" />
          <div className="relative flex items-center gap-1 border-t border-border pt-1.5"><button type="button" aria-label="Anexar" title="Anexar arquivo" className="flex size-7 items-center justify-center rounded-md text-faint hover:bg-hover hover:text-foreground"><Paperclip className="size-3.5" /></button><select value={sandbox} onChange={(event) => setSandbox(event.target.value as typeof sandbox)} aria-label="Permissões do agente" className="h-7 max-w-36 rounded-md border border-border bg-background px-2 text-[10px] text-muted-foreground"><option value="read-only">Somente leitura</option><option value="workspace-write">Acesso controlado</option></select><button type="button" onClick={() => setAdvancedOpen((open) => !open)} aria-label="Configurações avançadas" title="Configurações avançadas" className={`flex size-7 items-center justify-center rounded-md ${advancedOpen ? 'bg-hover text-foreground' : 'text-faint hover:bg-hover hover:text-foreground'}`}><SlidersHorizontal className="size-3.5" /></button>{advancedOpen && <div className="chat-advanced-popover absolute bottom-9 left-16 z-20 w-64 rounded-lg border border-border bg-surface p-3 text-[10px] text-muted-foreground shadow-xl"><strong className="block text-[11px] text-foreground">Configurações do agente</strong><p className="mt-2 leading-relaxed">Modelos e níveis de raciocínio são controlados pelo adaptador real e não estão expostos separadamente nesta instalação.</p><p className="mt-2 text-faint">A permissão escolhida acima é aplicada na criação da sessão.</p></div>}<button type="button" onClick={isRecording ? cancelVoiceCapture : () => void startVoiceCapture()} aria-label={isRecording ? 'Cancelar gravação' : 'Gravar mensagem'} title={isRecording ? 'Cancelar gravação' : 'Gravar mensagem'} className={`ml-auto flex size-7 items-center justify-center rounded-md ${isRecording ? 'bg-err/15 text-err' : 'text-faint hover:bg-hover hover:text-foreground'}`}>{isRecording ? <Square className="size-3" /> : <Mic className="size-3.5" />}</button><button type="submit" aria-label="Enviar" disabled={!prompt.trim() || busy || !project || !selectedAdapter?.installed} title={selectedAdapter?.installed ? 'Enviar para o agente' : 'Agente indisponível'} className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-35"><Send className="size-3.5" /></button></div>
        </form>
      </section>
    </main>
  );
}
