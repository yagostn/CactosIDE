import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { ArrowDown, ExternalLink, Gauge, History, Plus, RotateCcw, Search, Shield, ShieldCheck, Check } from 'lucide-react';
import type { AgentAdapterInfo, AgentEvent, AgentSessionRecord, Project, Workspace } from '@cactos-ide/shared-types';
import {
  detectAgents,
  detectRemoteAgents,
  isTauriRuntime,
  listAgentHistory,
  listAgentSessions,
  parseAgentEvent,
  readProjectFile,
  resumeAgentSession,
  resolveApproval,
  runtimeErrorMessage,
  selectFile,
  startAgentSession,
  stopAgentSession,
  type AgentProvider,
} from '../lib/runtime';
import { agentDisplayName, projectHostId } from '../lib/agent-meta';
import { hostSettings, isEnabled, readAgentSettings } from '../lib/agent-settings';
import { useAgentAuth } from '../lib/agent-auth';
import { appendAgentText, filterSessions, isTextStreamAgent, mergeHistoryLines, relativeTime, sessionTitle, type ChatLineLike } from '../lib/chat-history';
import { readJson, writeJson } from '../lib/safe-storage';
import { loadPreferences } from './settings/preferences';
import { AgentAvatar } from './chat/AgentAvatar';
import { AgentPicker } from './chat/AgentPicker';
import { ModelPicker } from './chat/ModelPicker';
import { ChatComposer, type ChatAttachment } from './chat/ChatComposer';
import { MessageContent } from './chat/MessageContent';
import { MediaChip, MediaPreviewDialog } from './chat/MediaChip';
import { useMediaAttachments } from './chat/use-media-attachments';
import { useVoiceMessage } from './chat/use-voice-message';
import { readMediaSettings } from '../lib/media-settings';
import { autoCheckpoint, autoCheckpointNotice } from '../lib/checkpoints';
import { agentMediaSupport, imageSupport, pickImages, type AgentMediaSupport, type MediaFile } from '../lib/media';
import { orch } from '../lib/orchestrator';
import { showExecOnCanvas } from '../lib/exec-nav';
import { Menu, MenuItem, MenuSeparator } from './shared/Menu';
import { askConfirm } from './shared/dialogs';
import { STORAGE_KEY } from './settings/preferences';
import { useAgentStatuses } from './status-bar/use-agent-statuses';
import { formatReset } from './status-bar/status-model';

type ChatWorkspaceProps = {
  project: Project | null;
  workspace: Workspace | null;
  initialProvider?: AgentProvider;
  initialPrompt?: string;
  /** Conversa desta aba: string = restaurar; null = aba nova em branco; undefined = abre a mais recente (abas antigas). */
  initialSessionId?: string | null;
  /** Avisa a aba qual conversa está aberta, para restaurar ao reabrir o app. */
  onSessionChange?: (sessionId: string | null) => void;
  onChatMeta?: (agentId: string, firstPrompt: string) => void;
  /** "+": abre OUTRA aba de chat em branco (sem isso, limpa a conversa atual). */
  onNewChat?: () => void;
  /** Histórico: se a conversa já está aberta em outra aba, foca essa aba e devolve true. */
  onFocusSession?: (sessionId: string) => boolean;
  /** Histórico: abre a conversa numa nova aba. */
  onOpenSessionInNewTab?: (session: AgentSessionRecord) => void;
  /** Abre Configurações → Agentes. */
  onOpenAgentSettings?: () => void;
};

type FailedChatRequest = { text: string; files: ChatAttachment[]; images: MediaFile[]; tempId: string };
type PendingWriteApproval = FailedChatRequest & { requestId: string };
type ChatLine = ChatLineLike;

const CHAT_AGENT_KEY = 'cactos-ide.chat-agent.v1';
const SANDBOX_LABEL = { 'read-only': 'somente leitura', 'workspace-write': 'escrita no projeto' } as const;
const STICK_THRESHOLD = 80;
const loadMediaPushToTalk = () => readMediaSettings().voice.pushToTalk;

const agentStatusLabel = (status: string) =>
  status === 'running' ? 'Executando' : status === 'waiting' || status === 'pending' ? 'Aguardando' : status === 'error' || status === 'failed' ? 'Erro' : status === 'ended' || status === 'stopped' ? 'Encerrado' : 'Ocioso';

const isRecord = (value: unknown): value is Record<string, string> => typeof value === 'object' && value !== null;
const rememberedAgent = (projectId: string | undefined): string | null => (projectId ? (readJson<Record<string, string>>(CHAT_AGENT_KEY, {}, isRecord)[projectId] ?? null) : null);
const rememberAgent = (projectId: string | undefined, agentId: string) => {
  if (projectId) writeJson(CHAT_AGENT_KEY, { ...readJson<Record<string, string>>(CHAT_AGENT_KEY, {}, isRecord), [projectId]: agentId });
};

/** Agente padrão escolhido em Configurações → Agentes (só se for explícito, habilitado e tiver adaptador de chat). */
function explicitDefaultAgent(): string | null {
  const host = hostSettings(readAgentSettings(), 'local');
  return host.defaultAgent !== 'auto' && ['codex', 'claude', 'gemini'].includes(host.defaultAgent) && isEnabled(host, host.defaultAgent) ? host.defaultAgent : null;
}

export function ChatWorkspace({ project, initialProvider, initialPrompt, initialSessionId, onSessionChange, onChatMeta, onNewChat, onFocusSession, onOpenSessionInNewTab, onOpenAgentSettings }: ChatWorkspaceProps) {
  const [sessions, setSessions] = useState<AgentSessionRecord[]>([]);
  const { statuses: agentStatuses } = useAgentStatuses(project, sessions);
  const [adapters, setAdapters] = useState<AgentAdapterInfo[]>([]);
  const [adaptersLoaded, setAdaptersLoaded] = useState(false);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialSessionId ?? null);
  const [historyQuery, setHistoryQuery] = useState('');
  const autoSelectLatest = initialSessionId === undefined;
  const [provider, setProvider] = useState<string>(() => initialProvider ?? rememberedAgent(project?.id) ?? explicitDefaultAgent() ?? 'claude');
  const [model, setModel] = useState('');
  const [prompt, setPrompt] = useState(initialPrompt ?? '');
  const [linesBySession, setLinesBySession] = useState<Record<string, ChatLine[]>>({});
  const [busy, setBusy] = useState(false);
  const [sandbox, setSandbox] = useState<'read-only' | 'workspace-write'>(() => loadPreferences().agentSandbox);
  const [error, setError] = useState('');
  const [failedPrompt, setFailedPrompt] = useState<FailedChatRequest | null>(null);
  const [pendingWriteApproval, setPendingWriteApproval] = useState<PendingWriteApproval | null>(null);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [stuck, setStuck] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const providerChosen = useRef(Boolean(initialProvider));
  const mediaAtt = useMediaAttachments(project?.path ?? null);
  const [mediaSupport, setMediaSupport] = useState<AgentMediaSupport[]>([]);
  const [previewFile, setPreviewFile] = useState<MediaFile | null>(null);
  useEffect(() => {
    const syncSandbox = (event: Event) => {
      const detail = (event as CustomEvent<{ agentSandbox?: unknown }>).detail;
      if (detail?.agentSandbox === 'read-only' || detail?.agentSandbox === 'workspace-write') setSandbox(detail.agentSandbox);
    };
    window.addEventListener('cactos-ide:preferences', syncSandbox);
    return () => window.removeEventListener('cactos-ide:preferences', syncSandbox);
  }, []);
  useEffect(() => { void agentMediaSupport().then(setMediaSupport).catch(() => undefined); }, []);
  const submitRef = useRef<(text?: string) => void>(() => undefined);
  const voice = useVoiceMessage({ prompt, setPrompt, setError, projectPath: project?.path ?? null, onAutoSend: (text) => submitRef.current(text) });
  const agentAuth = useAgentAuth(adapters.filter((agent) => agent.installed && agent.executionContext === 'local').map((agent) => agent.id), isTauriRuntime);

  const refresh = useCallback(async () => {
    if (!isTauriRuntime) {
      setSessions([]);
      setAdapters([]);
      return;
    }
    try {
      const [nextSessions, nextAdapters] = await Promise.all([
        project ? listAgentSessions(project.path) : Promise.resolve([]),
        project?.path.startsWith('ssh://') ? detectRemoteAgents(project.path) : detectAgents(project?.path),
      ]);
      setSessions(nextSessions);
      setAdapters(nextAdapters);
      setAdaptersLoaded(true);
      if (!selectedSessionId && autoSelectLatest && nextSessions[0]) {
        setSelectedSessionId(nextSessions[0].id);
        setProvider(nextSessions[0].agentId);
      } else if (!selectedSessionId && !providerChosen.current && !initialProvider) {
        // Sem escolha prévia, usa o primeiro agente realmente instalado.
        const enabled = hostSettings(readAgentSettings(), project ? projectHostId(project.path) : 'local');
        const installed = nextAdapters.filter((agent) => agent.installed && agent.capabilities.includes('headless') && isEnabled(enabled, agent.id));
        if (installed.length && !installed.some((agent) => agent.id === provider)) setProvider(installed[0].id);
      }
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível carregar as sessões.'));
    }
  }, [project, selectedSessionId, provider, autoSelectLatest, initialProvider]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  const projectKey = `${project?.id ?? ''}|${initialProvider ?? ''}`;
  const lastProjectKey = useRef(projectKey);
  useEffect(() => {
    // Só reseta quando o projeto/agente realmente mudou: a conversa restaurada da aba deve ser preservada
    // (inclusive no remount duplo do StrictMode em desenvolvimento).
    if (lastProjectKey.current === projectKey) return;
    lastProjectKey.current = projectKey;
    setSelectedSessionId(null);
    setLinesBySession({});
    providerChosen.current = Boolean(initialProvider);
    const remembered = rememberedAgent(project?.id);
    if (remembered && !initialProvider) setProvider(remembered);
  }, [project?.id, initialProvider]);
  useEffect(() => {
    onSessionChange?.(selectedSessionId);
  }, [selectedSessionId]);
  useEffect(() => {
    const key = `cactos-ide.chat-model.v1:${project?.id ?? 'none'}:${provider}`;
    try { setModel(localStorage.getItem(key) ?? ''); } catch { setModel(''); }
  }, [project?.id, provider]);
  useEffect(() => {
    if (!project || !selectedSessionId || !isTauriRuntime) return;
    let cancelled = false;
    void listAgentHistory(project.path, selectedSessionId)
      .then((history) => {
        if (cancelled) return;
        const persisted = history.reduce<ChatLine[]>((lines, record) => {
          // stderr contém logs operacionais da CLI (por exemplo, falhas OAuth do MCP), não mensagens da conversa.
          if (record.role !== 'user' && record.eventType === 'stderr') return lines;
          if (record.role === 'user') return record.content?.trim() ? [...lines, { id: `history-${record.id}`, role: 'user', text: record.content.trim() }] : lines;
          return appendAgentText(lines, `history-${record.id}`, record.content, record.eventType === 'raw');
        }, []);
        setLinesBySession((current) => ({ ...current, [selectedSessionId]: mergeHistoryLines(persisted, current[selectedSessionId] ?? []) }));
      })
      .catch((caught) => {
        if (!cancelled) setError(runtimeErrorMessage(caught, 'Não foi possível carregar o histórico da conversa.'));
      });
    return () => {
      cancelled = true;
    };
  }, [project, selectedSessionId]);
  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false;
    const cleanups: Array<() => void> = [];
    void listen<unknown>('agent-event', (event) => {
      const parsed: AgentEvent = parseAgentEvent(event.payload);
      // Não exibe saída stderr como se fosse a resposta do agente.
      if (parsed.eventType === 'stderr') return;
      const raw = parsed.eventType === 'raw';
      if (!raw && !parsed.content?.trim()) return;
      setLinesBySession((current) => ({
        ...current,
        [parsed.sessionId]: appendAgentText(current[parsed.sessionId] ?? [], `${parsed.sessionId}-${Date.now()}-${Math.random()}`, parsed.content, raw),
      }));
    }).then((cleanup) => (disposed ? cleanup() : cleanups.push(cleanup)));
    void listen('agent-session-exit', () => void refresh()).then((cleanup) => (disposed ? cleanup() : cleanups.push(cleanup)));
    return () => {
      disposed = true;
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [refresh]);

  const selectedSession = useMemo(() => sessions.find((session) => session.id === selectedSessionId) ?? null, [sessions, selectedSessionId]);
  useEffect(() => {
    const firstPrompt = selectedSession?.preview?.split(/Contexto de arquivos anexados/)[0].split('\n').map((line) => line.trim()).find(Boolean);
    if (selectedSession && firstPrompt) onChatMeta?.(selectedSession.agentId, firstPrompt);
  }, [selectedSession, onChatMeta]);
  const chatLines = selectedSessionId ? (linesBySession[selectedSessionId] ?? []) : [];
  const hostId = project ? projectHostId(project.path) : 'local';
  const enabledAgents = hostSettings(readAgentSettings(), hostId);
  // O chat só lista agentes com protocolo estruturado verificado (Codex, Claude Code, Gemini). Os demais abrem em terminal.
  const chatAdapters = adapters.filter((agent) => agent.installed && agent.capabilities.includes('headless') && !isTextStreamAgent(agent.id) && isEnabled(enabledAgents, agent.id));
  const selectedAdapter = chatAdapters.find((agent) => agent.id === provider);
  const running = busy || selectedSession?.status === 'running';
  const setSandboxPreference = async (next: 'read-only' | 'workspace-write') => {
    if (next === sandbox) return;
    if (next === 'workspace-write') {
      const confirmed = await askConfirm({
        title: 'Permitir escrita no projeto?',
        description: 'O agente poderá alterar arquivos. A IDE solicitará aprovação antes de liberar cada operação de escrita.',
        confirmLabel: 'Permitir escrita',
      });
      if (!confirmed) return;
    }
    const nextPreferences = { ...loadPreferences(), agentSandbox: next };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(nextPreferences)); } catch { /* mantém a escolha nesta conversa */ }
    setSandbox(next);
    window.dispatchEvent(new CustomEvent('cactos-ide:preferences', { detail: nextPreferences }));
  };

  // Identidade de cada resposta = agente REAL da sessão (metadado persistido), nunca o selecionado agora.
  const responder = (sessionId: string | null): string | null => {
    if (!sessionId) return null;
    const session = sessions.find((item) => item.id === sessionId);
    if (session) return session.agentId;
    return sessionId.startsWith('pending-') ? provider : null;
  };
  const lineAgent = responder(selectedSessionId);

  useEffect(() => {
    const node = scrollRef.current;
    if (node && stuck) node.scrollTop = node.scrollHeight;
  }, [chatLines.length, busy, stuck]);

  const chooseSession = (session: AgentSessionRecord) => {
    setSelectedSessionId(session.id);
    setProvider(session.agentId);
    setStuck(true);
  };
  const newConversation = () => {
    if (onNewChat) return onNewChat();
    setSelectedSessionId(null);
    setPrompt('');
    setError('');
    setFailedPrompt(null);
  };
  const chooseAgent = (agentId: string) => {
    providerChosen.current = true;
    setProvider(agentId);
    setSelectedSessionId(null);
    setError('');
    rememberAgent(project?.id, agentId);
  };

  const attachFile = async () => {
    if (!project || !isTauriRuntime) {
      setError('Anexos exigem a janela Tauri e um projeto local selecionado.');
      return;
    }
    if (project.path.startsWith('ssh://')) {
      setError('Anexos por seletor ainda não leem arquivos remotos. Abra o arquivo no Explorer remoto e use o contexto do agente.');
      return;
    }
    const selectedPath = await selectFile();
    if (!selectedPath) return;
    const root = project.path.replaceAll('\\', '/').replace(/\/$/, '');
    const normalizedPath = selectedPath.replaceAll('\\', '/');
    if (!normalizedPath.startsWith(`${root}/`)) {
      setError('Por segurança, anexos precisam estar dentro da pasta do projeto.');
      return;
    }
    const relativePath = normalizedPath.slice(root.length + 1);
    try {
      const file = await readProjectFile(project.path, relativePath);
      setAttachments((current) => (current.some((attachment) => attachment.path === relativePath) ? current : [...current, { path: relativePath, content: file.content }]));
      setError('');
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível ler o anexo como arquivo de texto.'));
    }
  };

  const send = async (text: string, files: ChatAttachment[], images: MediaFile[] = [], approvalId: string | null = null, retryTempId?: string) => {
    if (!project || !isTauriRuntime) return;
    const context = files.length > 0 ? `\n\nContexto de arquivos anexados pelo usuário:\n${files.map((attachment) => `--- ${attachment.path} ---\n${attachment.content}`).join('\n')}` : '';
    const requestText = `${text}${context}`;
    setBusy(true);
    setError('');
    setFailedPrompt(null);
    setPendingWriteApproval(null);
    setStuck(true);
    // Só passa o argumento de imagens quando há imagens (sessões sem mídia seguem exatamente como antes).
    const imageArgs: [string[]] | [] = images.length ? [images.map((image) => image.path)] : [];
    const tempId = retryTempId ?? selectedSessionId ?? `pending-${Date.now()}`;
    if (!retryTempId) onChatMeta?.(provider, text);
    const sessionSandbox = selectedSession ? selectedSession.sandbox : loadPreferences().agentSandbox;
    if (!retryTempId) setLinesBySession((current) => ({
      ...current,
      [tempId]: [...(current[tempId] ?? []), { id: `user-${Date.now()}`, role: 'user', text: files.length ? `${text}\n\nAnexos: ${files.map((attachment) => attachment.path).join(', ')}` : text, ...(images.length ? { media: images } : {}) }],
    }));
    try {
      // Antes de uma sessão que pode escrever no projeto, guarda o estado atual (se a opção estiver ligada).
      if (sessionSandbox === 'workspace-write' && !retryTempId) {
        const checkpoint = await autoCheckpoint(project.path, agentDisplayName(selectedSession?.agentId ?? provider), selectedSession?.agentId ?? provider);
        const note = autoCheckpointNotice(checkpoint);
        if (note) setLinesBySession((current) => ({ ...current, [tempId]: [...(current[tempId] ?? []), { id: `checkpoint-${Date.now()}`, role: 'system', text: note }] }));
      }
      const session =
        selectedSession && (selectedSession.externalSessionId || isTextStreamAgent(selectedSession.agentId)) && selectedSession.status !== 'running'
          ? await resumeAgentSession(project.path, selectedSession.id, requestText, selectedSession.sandbox as 'read-only' | 'workspace-write', approvalId, model || null, ...imageArgs)
          : await startAgentSession(project.path, provider as AgentProvider, requestText, loadPreferences().agentSandbox, approvalId, model || null, ...imageArgs);
      if (tempId !== session.id)
        setLinesBySession((current) => {
          const pending = current[tempId] ?? [];
          const rest = { ...current };
          delete rest[tempId];
          return { ...rest, [session.id]: [...(rest[session.id] ?? []), ...pending] };
        });
      setSelectedSessionId(session.id);
      setProvider(session.agentId);
      // Mesma sessão, vista pelo orquestrador: Canvas e Terminal passam a acompanhar esta execução.
      void orch.adoptSession(project.path, session.id, text).then((task) => showExecOnCanvas(task, false)).catch(() => undefined);
      await refresh();
    } catch (caught) {
      const message = runtimeErrorMessage(caught, 'Não foi possível iniciar a sessão do agente.');
      const requestId = /escrita exige aprovação; solicitação ([0-9a-f-]{36}) criada/i.exec(message)?.[1];
      if (requestId) {
        setPendingWriteApproval({ requestId, text, files, images, tempId });
        setError('O agente solicitou permissão para modificar arquivos. Aprove para continuar.');
      } else {
        setError(message);
        setFailedPrompt({ text, files, images, tempId });
        if (files.length) setAttachments(files);
        if (images.length) mediaAtt.restore(images);
      }
    } finally {
      setBusy(false);
    }
  };

  const approvePendingWrite = async () => {
    const pending = pendingWriteApproval;
    if (!pending || busy) return;
    setBusy(true);
    setError('');
    try {
      await resolveApproval(pending.requestId, 'approved');
      setPendingWriteApproval(null);
      await send(pending.text, pending.files, pending.images, pending.requestId, pending.tempId);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível autorizar a escrita no projeto.'));
    } finally {
      setBusy(false);
    }
  };

  const denyPendingWrite = async () => {
    const pending = pendingWriteApproval;
    if (!pending || busy) return;
    setBusy(true);
    setError('');
    try {
      await resolveApproval(pending.requestId, 'denied');
      setPendingWriteApproval(null);
      setPrompt(pending.text);
      setAttachments(pending.files);
      if (pending.images.length) mediaAtt.restore(pending.images);
      setLinesBySession((current) => {
        const next = { ...current };
        if (pending.tempId.startsWith('pending-')) delete next[pending.tempId];
        return next;
      });
      setError('Solicitação recusada. A mensagem voltou ao campo de edição.');
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível recusar a solicitação de escrita.'));
    } finally {
      setBusy(false);
    }
  };

  const submit = (override?: string) => {
    const images = mediaAtt.media;
    // Imagem sem texto: a instrução padrão evita enviar uma mensagem vazia ao agente.
    const text = (override ?? prompt).trim() || (images.length ? 'Analise a(s) imagem(ns) anexada(s).' : '');
    if (!text || busy || !canSendNow) return;
    const files = attachments;
    setPrompt('');
    setAttachments([]);
    mediaAtt.clear();
    void send(text, files, images);
  };
  submitRef.current = submit;

  const stop = async () => {
    if (!project || !selectedSession) return;
    try {
      await stopAgentSession(project.path, selectedSession.id);
      await refresh();
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível parar o agente.'));
    }
  };

  // Imagens só seguem para agentes cuja CLI tem mecanismo verificado (o backend repete essa checagem).
  const sessionAgent = selectedSession?.agentId ?? provider;
  const imagesBlocked = mediaAtt.media.some((file) => file.kind === 'image') && mediaSupport.length > 0 && imageSupport(mediaSupport, sessionAgent) === 'none';
  const mediaReason = imagesBlocked ? `${agentDisplayName(sessionAgent)} não aceita imagens: remova o anexo ou troque de agente` : null;
  const canSendNow = Boolean(project) && isTauriRuntime && Boolean(selectedAdapter?.installed) && !imagesBlocked;
  const disabledReason = !isTauriRuntime
    ? 'Disponível na janela desktop'
    : !project
      ? 'Abra um projeto para conversar'
      : adaptersLoaded && chatAdapters.length === 0
        ? 'Nenhum agente de conversa instalado neste host'
        : adaptersLoaded && !selectedAdapter
          ? `${agentDisplayName(provider)} não oferece conversa neste host. Escolha outro agente.`
          : mediaReason;
  const canSend = (Boolean(prompt.trim()) || mediaAtt.media.length > 0) && !busy && canSendNow;

  const onScroll = () => {
    const node = scrollRef.current;
    if (node) setStuck(node.scrollHeight - node.scrollTop - node.clientHeight < STICK_THRESHOLD);
  };

  const historyButton = (
    <Menu
          label="Histórico de conversas"
          align="end"
          width={300}
          placement="top"
          anchorSelector=".chat-composer"
          trigger={({ open, toggle, ref, menuId }) => (
            <button ref={ref} type="button" className="cx-icon-button cx-icon-button--sm" aria-label="Histórico de conversas" title="Histórico de conversas" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><History size={15} aria-hidden /></button>
          )}
        >
          {(close) => {
            const visible = filterSessions(sessions, historyQuery, agentDisplayName);
            return (
              <div className="chat-history">
                <div className="chat-history-head"><strong>Conversas recentes</strong><small>{sessions.length}</small></div>
                <MenuItem icon={<Plus size={14} />} onSelect={() => { close(); newConversation(); }}>Nova conversa</MenuItem>
                <MenuSeparator />
                {sessions.length >= 6 && (
                  <label className="chat-history-search"><Search size={13} aria-hidden /><input type="search" aria-label="Buscar conversas" placeholder="Buscar conversas" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} /></label>
                )}
                {sessions.length === 0 ? <p className="cx-menu-empty">Nenhuma conversa neste projeto.</p> : visible.length === 0 ? <p className="cx-menu-empty">Nenhuma conversa encontrada.</p> : visible.map((session) => (
                  <div key={session.id} className="chat-history-row" data-selected={session.id === selectedSessionId || undefined}>
                    <button type="button" role="menuitem" className="chat-history-item" onClick={() => { if (!onFocusSession?.(session.id)) chooseSession(session); close(); }}>
                      <AgentAvatar agentId={session.agentId} size={20} />
                      <span className="chat-history-copy"><strong>{sessionTitle(session)}</strong><small>{agentDisplayName(session.agentId)} · {relativeTime(session.createdAt)} · {agentStatusLabel(session.status)}</small></span>
                    </button>
                    {onOpenSessionInNewTab && <button type="button" className="chat-icon-button" aria-label={`Abrir "${sessionTitle(session)}" em nova aba`} title="Abrir em nova aba" onClick={() => { onOpenSessionInNewTab(session); close(); }}><ExternalLink size={13} aria-hidden /></button>}
                  </div>
                ))}
              </div>
            );
          }}
    </Menu>
  );
  const usageAgentId = selectedSession?.agentId ?? provider;
  const usageStatus = agentStatuses.find((status) => status.id === usageAgentId);
  const usageWindows = usageStatus?.quota?.windows ?? [];
  const usageLabel = usageWindows.length
    ? usageWindows.map((window) => `${window.label} ${Math.round(window.usedPercent)}%`).join(' · ')
    : 'Uso indisponível';
  const permissionButton = (
    <Menu
      label="Permissões do agente"
      placement="top"
      width={260}
      anchorSelector=".chat-composer"
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="chat-composer-icon" aria-label={`Permissão: ${sandbox === 'read-only' ? 'somente leitura' : 'escrita com aprovação'}`} title="Permissões do agente" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}>
          {sandbox === 'read-only' ? <Shield size={15} aria-hidden /> : <ShieldCheck size={15} aria-hidden />}
        </button>
      )}
    >
      {(close) => <div className="chat-permission-menu">
        <MenuItem icon={<Shield size={14} />} trailing={sandbox === 'read-only' ? <Check size={13} /> : undefined} onSelect={() => { close(); void setSandboxPreference('read-only'); }}>Somente leitura</MenuItem>
        <MenuItem icon={<ShieldCheck size={14} />} trailing={sandbox === 'workspace-write' ? <Check size={13} /> : undefined} onSelect={() => { close(); void setSandboxPreference('workspace-write'); }}>Escrita com aprovação</MenuItem>
        <p>As novas conversas pedem sua aprovação antes de modificar arquivos.</p>
      </div>}
    </Menu>
  );
  const contextButton = (
    <Menu
      label="Consumo do agente"
      placement="top"
      width={300}
      anchorSelector=".chat-composer"
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="chat-context-trigger" aria-label={`Consumo de ${agentDisplayName(usageAgentId)}: ${usageLabel}`} title="Consumo informado pelo agente" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}>
          <Gauge size={14} aria-hidden /><span>{usageLabel}</span>
        </button>
      )}
    >
      {() => <div className="chat-context-menu"><strong>Consumo · {agentDisplayName(usageAgentId)}</strong>{usageWindows.length ? <>{usageWindows.map((window) => <div className="chat-usage-window" key={`${window.label}-${window.resetsAt}`}><span>{window.label}</span><b>{Math.round(window.usedPercent)}% usado</b>{window.resetsAt && <small>Zera em {formatReset(window.resetsAt) ?? '—'}</small>}</div>)}<p>Fonte: {usageStatus?.quota?.source ?? 'agente selecionado'}. Os valores são fornecidos pelo agente.</p></> : <p>{usageStatus?.quotaNote ?? 'Este agente não disponibiliza dados de consumo horário ou semanal. A estimativa de texto visível não representa o consumo da conta.'}</p>}</div>}
    </Menu>
  );

  return (
    <main className="cactos-chat-workspace chat-root">

      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
        {chatLines.length === 0 ? (
          <div className="chat-empty">
            <img src="/brand/cactos-mark-green.png" alt="Cactos" width={56} height={56} />
            <h1>O que vamos construir?</h1>
            <p>Converse com seus agentes de IA e desenvolva diretamente no seu projeto.</p>
            {!isTauriRuntime && <small>Sessões reais ficam disponíveis na janela Cactos IDE.</small>}
          </div>
        ) : (
          <div className="chat-thread" role="log" aria-live="polite" aria-label="Conversa">
            {chatLines.map((line, index) => {
              const previous = chatLines[index - 1];
              const groupStart = line.role === 'user' || !previous || previous.role !== line.role;
              if (line.role === 'system') return <article key={line.id} className="chat-msg chat-msg--system" role="status">{line.text}</article>;
              return line.role === 'user' ? (
                <article key={line.id} className="chat-msg chat-msg--user"><div className="chat-bubble">{line.text}{line.media?.length ? <div className="chat-bubble-media">{line.media.map((file) => <MediaChip key={file.path} file={file} onOpen={setPreviewFile} />)}</div> : null}</div></article>
              ) : (
                <article key={line.id} className="chat-msg chat-msg--agent" data-grouped={!groupStart || undefined}>
                  <span className="chat-msg-avatar">{groupStart && <AgentAvatar agentId={lineAgent} size={26} />}</span>
                  <div className="chat-msg-body">
                    {groupStart && <strong className="chat-msg-author">{lineAgent ? agentDisplayName(lineAgent) : 'Agente'}</strong>}
                    <MessageContent text={line.text} />
                  </div>
                </article>
              );
            })}
            {running && <div className="chat-typing" role="status"><AgentAvatar agentId={lineAgent ?? provider} size={20} /><span>{agentDisplayName(lineAgent ?? provider)} está trabalhando…</span></div>}
          </div>
        )}
        {!stuck && chatLines.length > 0 && (
          <button type="button" className="chat-jump" onClick={() => { setStuck(true); }} aria-label="Ir para a mensagem mais recente"><ArrowDown size={14} aria-hidden /> Mais recentes</button>
        )}
      </div>

      {error && (
        <div className={`chat-error${pendingWriteApproval ? ' chat-error--approval' : ''}`} role="alert">
          <span>{error}</span>
          {pendingWriteApproval ? <>
            <button type="button" disabled={busy} onClick={() => void approvePendingWrite()}>Aprovar e enviar</button>
            <button type="button" disabled={busy} onClick={() => void denyPendingWrite()}>Negar</button>
          </> : <>
            {failedPrompt && <button type="button" disabled={busy} onClick={() => void send(failedPrompt.text, failedPrompt.files, failedPrompt.images, null, failedPrompt.tempId)}><RotateCcw size={12} aria-hidden /> Tentar novamente</button>}
            <button type="button" aria-label="Dispensar erro" onClick={() => { setError(''); setFailedPrompt(null); }}>×</button>
          </>}
        </div>
      )}
      <MediaPreviewDialog file={previewFile} onClose={() => setPreviewFile(null)} />
      <ChatComposer
        value={prompt}
        onChange={setPrompt}
        onSubmit={() => submit()}
        onStop={() => void stop()}
        onAttach={() => void attachFile()}
        voice={{ state: voice.state, level: voice.level, seconds: voice.seconds, pushToTalk: loadMediaPushToTalk(), onToggle: voice.toggle, onPressStart: voice.pressStart, onPressEnd: voice.pressEnd, onCancel: voice.cancel }}
        media={{
          items: mediaAtt.media,
          busy: mediaAtt.busy,
          notice: mediaAtt.notice,
          onRemove: mediaAtt.remove,
          onOpen: setPreviewFile,
          onDismissNotice: mediaAtt.dismiss,
          onPasteFiles: (files) => void mediaAtt.addFiles(files),
          onDropPaths: (paths) => void mediaAtt.addPaths(paths),
          onUnsupported: mediaAtt.report,
          onPickImages: () => void pickImages().then((paths) => (paths.length ? mediaAtt.addPaths(paths) : undefined)).catch((caught) => mediaAtt.report(runtimeErrorMessage(caught, 'Não foi possível abrir o seletor de imagens.'))),
          onCapture: (mode) => void mediaAtt.capture(mode),
        }}
        running={Boolean(selectedSession?.status === 'running')}
        canSend={canSend}
        disabledReason={disabledReason}
        enterSends={loadPreferences().chatEnterSends}
        attachments={attachments}
        onRemoveAttachment={(path) => setAttachments((current) => current.filter((item) => item.path !== path))}
        agentPicker={<AgentPicker adapters={chatAdapters} selected={provider} onSelect={chooseAgent} hostLabel={hostId === 'local' ? 'local' : 'SSH'} sandboxLabel={SANDBOX_LABEL[sandbox]} authById={agentAuth.auth} onOpenAgents={onOpenAgentSettings} />}
        historyButton={historyButton}
        permissionButton={permissionButton}
        contextButton={contextButton}
        modelPicker={<ModelPicker projectId={project?.id} provider={provider} value={model} onChange={(next) => {
          setModel(next);
          try { localStorage.setItem(`cactos-ide.chat-model.v1:${project?.id ?? 'none'}:${provider}`, next); } catch { /* preferência opcional */ }
        }} />}
      />
    </main>
  );
}
