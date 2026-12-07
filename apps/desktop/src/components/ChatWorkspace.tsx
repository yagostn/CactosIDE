import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { ArrowDown, ExternalLink, History, MessageSquarePlus, Plus, RotateCcw, Search, SplitSquareVertical, SquareTerminal } from 'lucide-react';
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
import { filterSessions, isTextStreamAgent, mergeHistoryLines, relativeTime, sessionTitle, type ChatLineLike } from '../lib/chat-history';
import { appendAgentEvent } from '../lib/agent-timeline';
import { ChatThread } from './chat/ChatThread';
import { useRepoStatus } from '../stores/repo-status-store';
import { readJson, writeJson } from '../lib/safe-storage';
import { loadPreferences } from './settings/preferences';
import { AgentAvatar } from './chat/AgentAvatar';
import { AgentPicker } from './chat/AgentPicker';
import { ModelPicker } from './chat/ModelPicker';
import { MessageQueue } from './chat/MessageQueue';
import { BackgroundCommands } from './chat/BackgroundCommands';
import { applyCommandEvent, type BackgroundCommand } from '../lib/background-commands';
import { PermissionMenu, type PermissionChoice } from './chat/PermissionMenu';
import { UsageMenu } from './chat/UsageMenu';
import { ChatComposer, type ChatAttachment } from './chat/ChatComposer';
import { MediaPreviewDialog } from './chat/MediaChip';
import { useMediaAttachments } from './chat/use-media-attachments';
import { useVoiceMessage } from './chat/use-voice-message';
import { readMediaSettings } from '../lib/media-settings';
import { autoCheckpoint, autoCheckpointNotice, checkpointChanges, checkpointForMessage, checkpointList, checkpointRestore } from '../lib/checkpoints';
import { formatReply, parseReply, type ReplyTarget } from '../lib/chat-reply';
import { ReplyQuote } from './chat/ReplyQuote';
import { CHAT_WIDTHS, DEFAULT_CHAT_VIEW, updateChatView, useChatView } from '../lib/chat-view';
import { ChatViewMenu } from './chat/ChatViewMenu';
import { REMOVED_AGENTS, supportsChat } from '../lib/agent-catalog';
import { PROMPT_COMMANDS, type SlashCommand } from '../lib/composer-suggestions';
import { agentMediaSupport, imageSupport, pickImages, type AgentMediaSupport, type MediaFile } from '../lib/media';
import { orch } from '../lib/orchestrator';
import { showExecOnCanvas } from '../lib/exec-nav';
import { Menu, MenuItem, MenuSeparator } from './shared/Menu';
import { askConfirm } from './shared/dialogs';
import { STORAGE_KEY } from './settings/preferences';
import { useAgentStatuses } from './status-bar/use-agent-statuses';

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
  /** Reabre a conversa atual na CLI, em uma aba de terminal. */
  onContinueInTerminal?: (session: AgentSessionRecord, executable: string) => void;
  /** Divide a aba (ou fecha o painel ao lado). */
  onToggleSplit?: () => void;
  split?: boolean;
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

const effortKey = (agentId: string) => `cactos-ide.chat-effort.v1:${agentId}`;
/** Agentes cuja CLI aceita nível de esforço. */
const EFFORT_AGENTS = new Set(['claude', 'codex']);
const modelKey = (scope: string, agentId: string) => `cactos-ide.chat-model.v1:${scope}:${agentId}`;
/** Modelo deste projeto ou, sem um, o último usado com o agente. */
const rememberedModel = (projectId: string | undefined, agentId: string): string => {
  try { return localStorage.getItem(modelKey(projectId ?? 'none', agentId)) || localStorage.getItem(modelKey('last', agentId)) || ''; } catch { return ''; }
};
const rememberModel = (projectId: string | undefined, agentId: string, model: string) => {
  try {
    localStorage.setItem(modelKey(projectId ?? 'none', agentId), model);
    localStorage.setItem(modelKey('last', agentId), model);
  } catch { /* preferência opcional */ }
};

/** Agente padrão escolhido em Configurações → Agentes (só se for explícito, habilitado e tiver adaptador de chat). */
function explicitDefaultAgent(): string | null {
  const host = hostSettings(readAgentSettings(), 'local');
  return host.defaultAgent !== 'auto' && ['codex', 'claude'].includes(host.defaultAgent) && isEnabled(host, host.defaultAgent) ? host.defaultAgent : null;
}

export function ChatWorkspace({ project, initialProvider, initialPrompt, initialSessionId, onSessionChange, onChatMeta, onNewChat, onFocusSession, onOpenSessionInNewTab, onOpenAgentSettings, onContinueInTerminal, onToggleSplit, split }: ChatWorkspaceProps) {
  const [focusSignal, setFocusSignal] = useState(0);
  const [replying, setReplying] = useState<ReplyTarget | null>(null);
  const [sessions, setSessions] = useState<AgentSessionRecord[]>([]);
  const { statuses: agentStatuses } = useAgentStatuses(project, sessions);
  const [adapters, setAdapters] = useState<AgentAdapterInfo[]>([]);
  const [adaptersLoaded, setAdaptersLoaded] = useState(false);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialSessionId ?? null);
  const [historyQuery, setHistoryQuery] = useState('');
  const autoSelectLatest = initialSessionId === undefined;
  const [provider, setProvider] = useState<string>(() => initialProvider ?? rememberedAgent(project?.id) ?? explicitDefaultAgent() ?? 'claude');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  /** Fila por conversa ('new' = conversa que ainda está sendo criada). Vive só enquanto a aba está aberta. */
  const [queues, setQueues] = useState<Record<string, Array<FailedChatRequest & { id: string }>>>({});
  /** Mensagem que o usuário mandou enviar agora, mesmo que a sessão não tenha concluído. */
  const [forced, setForced] = useState<string | null>(null);
  const [commandsBySession, setCommandsBySession] = useState<Record<string, BackgroundCommand[]>>({});
  const [prompt, setPrompt] = useState(initialPrompt ?? '');
  const [linesBySession, setLinesBySession] = useState<Record<string, ChatLine[]>>({});
  const [busy, setBusy] = useState(false);
  const [sandbox, setSandbox] = useState<'read-only' | 'workspace-write'>(() => loadPreferences().agentSandbox);
  const [permissionMode, setPermissionMode] = useState(() => loadPreferences().agentPermissionMode);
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
      setPermissionMode(loadPreferences().agentPermissionMode);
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
      const latest = nextSessions.find((session) => supportsChat(session.agentId));
      if (!selectedSessionId && autoSelectLatest && latest) {
        setSelectedSessionId(latest.id);
        setProvider(latest.agentId);
      } else if (!selectedSessionId && !providerChosen.current && !initialProvider) {
        // Sem escolha prévia, usa o primeiro agente realmente instalado.
        const enabled = hostSettings(readAgentSettings(), project ? projectHostId(project.path) : 'local');
        const installed = nextAdapters.filter((agent) => agent.installed && agent.capabilities.includes('headless') && supportsChat(agent.id) && isEnabled(enabled, agent.id));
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
  // A citação pertence à conversa em que foi escolhida.
  useEffect(() => setReplying(null), [selectedSessionId]);
  useEffect(() => {
    onSessionChange?.(selectedSessionId);
  }, [selectedSessionId]);
  useEffect(() => {
    setModel(rememberedModel(project?.id, provider));
    try { setEffort(localStorage.getItem(effortKey(provider)) ?? ''); } catch { setEffort(''); }
  }, [project?.id, provider]);
  useEffect(() => {
    if (!project || !selectedSessionId || !isTauriRuntime) return;
    let cancelled = false;
    const checkpoints = Promise.resolve().then(() => checkpointList(project.path)).catch(() => []);
    void Promise.all([listAgentHistory(project.path, selectedSessionId), checkpoints])
      .then(([history, saved]) => {
        if (cancelled) return;
        const persisted = history.reduce<ChatLine[]>((lines, record) => {
          const at = Date.parse(record.createdAt) || 0;
          if (record.role === 'user') return record.content?.trim() ? [...lines, { id: `history-${record.id}`, role: 'user', text: record.content.trim(), at, checkpointId: checkpointForMessage(saved, at)?.id }] : lines;
          let raw: unknown = null;
          try { raw = record.rawEvent ? JSON.parse(record.rawEvent) : null; } catch { /* evento antigo: usa o texto */ }
          // stderr (logs operacionais da CLI) é descartado pela própria linha do tempo.
          return appendAgentEvent(lines, { id: `history-${record.id}`, eventType: record.eventType, content: record.content, raw, at });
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
      // Antes do filtro de texto: eventos de comando não têm conteúdo.
      setCommandsBySession((current) => {
        const list = current[parsed.sessionId] ?? [];
        const next = applyCommandEvent(list, parsed.rawEvent, Date.now());
        return next === list ? current : { ...current, [parsed.sessionId]: next };
      });
      const timelineEvent = { id: `${parsed.sessionId}-${Date.now()}-${Math.random()}`, eventType: parsed.eventType, content: parsed.content, raw: parsed.rawEvent, at: Date.now() };
      setLinesBySession((current) => {
        const lines = current[parsed.sessionId] ?? [];
        const next = appendAgentEvent(lines, timelineEvent);
        return next === lines ? current : { ...current, [parsed.sessionId]: next };
      });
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
  const chatAdapters = adapters.filter((agent) => agent.installed && agent.capabilities.includes('headless') && !isTextStreamAgent(agent.id) && !REMOVED_AGENTS.includes(agent.id) && isEnabled(enabledAgents, agent.id));
  const selectedAdapter = chatAdapters.find((agent) => agent.id === provider);
  const running = busy || selectedSession?.status === 'running';
  // Conversa nova nunca fica num agente só de terminal (lembrado, padrão ou herdado do histórico).
  const fallbackAgent = chatAdapters[0]?.id ?? 'claude';
  useEffect(() => {
    if (!selectedSessionId && !supportsChat(provider)) setProvider(fallbackAgent);
  }, [selectedSessionId, provider, fallbackAgent]);
  const queueKey = selectedSessionId ?? 'new';
  const queue = queues[queueKey] ?? [];
  const setPermission = async (choice: PermissionChoice) => {
    if (choice === 'full') {
      if (permissionMode === 'full' && sandbox === 'workspace-write') return;
      const confirmed = await askConfirm({
        title: 'Ativar acesso total?',
        description: 'O agente executará comandos e poderá ler, alterar ou apagar qualquer arquivo deste computador, sem pedir aprovação. Vale para todos os projetos locais até você trocar o modo.',
        confirmLabel: 'Ativar acesso total',
        destructive: true,
      });
      if (!confirmed) return;
    } else if (choice !== 'read-only' && sandbox === 'read-only') {
      const confirmed = await askConfirm({
        title: 'Permitir escrita no projeto?',
        description: choice === 'ask' ? 'O agente poderá alterar arquivos depois que você aprovar.' : 'O agente poderá alterar arquivos do projeto sem pedir aprovação a cada vez.',
        confirmLabel: 'Permitir escrita',
      });
      if (!confirmed) return;
    }
    const nextPreferences = {
      ...loadPreferences(),
      agentSandbox: choice === 'read-only' ? 'read-only' as const : 'workspace-write' as const,
      ...(choice === 'read-only' ? {} : { agentPermissionMode: choice }),
    };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(nextPreferences)); } catch { /* mantém a escolha nesta conversa */ }
    setSandbox(nextPreferences.agentSandbox);
    setPermissionMode(nextPreferences.agentPermissionMode);
    window.dispatchEvent(new CustomEvent('cactos-ide:preferences', { detail: nextPreferences }));
  };

  // Identidade de cada resposta = agente REAL da sessão (metadado persistido), nunca o selecionado agora.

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

  const replyTo = (target: ReplyTarget) => {
    setReplying(target);
    setFocusSignal((value) => value + 1);
  };
  const jumpToLine = (lineId: string) => {
    scrollRef.current?.querySelector(`[data-line="${CSS.escape(lineId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const restoreBefore = async (checkpointId: string) => {
    if (!project || !selectedSessionId) return;
    try {
      const checkpoint = (await checkpointList(project.path)).find((item) => item.id === checkpointId);
      if (!checkpoint) return setError('Este checkpoint não existe mais (foi removido na limpeza).');
      const changes = await checkpointChanges(project.path, checkpoint.id);
      if (!changes.length) return setError('Os arquivos já estão como antes desta mensagem.');
      const confirmed = await askConfirm({
        title: 'Restaurar arquivos?',
        description: `${changes.length} arquivo(s) voltam ao estado de ${new Date(checkpoint.createdAt).toLocaleString('pt-BR')}. Arquivos novos são mantidos e o estado atual é salvo em outro checkpoint antes.`,
        confirmLabel: 'Restaurar',
        destructive: true,
      });
      if (!confirmed) return;
      const report = await checkpointRestore(project.path, checkpoint.id, null, false);
      const note = `Arquivos restaurados: ${report.restored} · removidos: ${report.removed} · novos mantidos: ${report.keptNew}.`;
      setLinesBySession((current) => ({ ...current, [selectedSessionId]: [...(current[selectedSessionId] ?? []), { id: `restore-${Date.now()}`, role: 'system', text: note }] }));
      void useRepoStatus.getState().refresh(project);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível restaurar o checkpoint.'));
    }
  };

  // Com o agente trabalhando, duas CLIs escreveriam na mesma conversa.
  const terminalSession = onContinueInTerminal && selectedSession && selectedSession.status !== 'running' && !busy ? selectedSession : null;
  const continueInTerminal = terminalSession
    ? () => onContinueInTerminal!(terminalSession, adapters.find((adapter) => adapter.id === terminalSession.agentId)?.executable || terminalSession.agentId)
    : undefined;
  const view = useChatView();
  const onChatKey = (event: React.KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    if (event.key.toLowerCase() === 'd' && onToggleSplit) onToggleSplit();
    else if (event.key === '=' || event.key === '+') updateChatView({ fontSize: view.fontSize + 1 });
    else if (event.key === '-') updateChatView({ fontSize: view.fontSize - 1 });
    else if (event.key === '0') updateChatView({ fontSize: DEFAULT_CHAT_VIEW.fontSize });
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const slashCommands: SlashCommand[] = [
    { name: 'novo', description: 'Nova conversa', run: () => newConversation() },
    ...(continueInTerminal ? [{ name: 'terminal', description: 'Continuar no terminal', run: continueInTerminal }] : []),
    ...(onToggleSplit ? [{ name: 'dividir', description: split ? 'Fechar a divisão' : 'Dividir à direita', run: onToggleSplit }] : []),
    ...(onOpenAgentSettings ? [{ name: 'config', description: 'Configurações de agentes', run: onOpenAgentSettings }] : []),
    { name: 'anexar', description: 'Anexar arquivo do projeto', run: () => void attachFile() },
    ...PROMPT_COMMANDS,
  ];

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
    const userLineId = `user-${Date.now()}`;
    if (!retryTempId) setLinesBySession((current) => ({
      ...current,
      [tempId]: [...(current[tempId] ?? []), { id: userLineId, role: 'user', at: Date.now(), text: files.length ? `${text}\n\nAnexos: ${files.map((attachment) => attachment.path).join(', ')}` : text, ...(images.length ? { media: images } : {}) }],
    }));
    try {
      // Antes de uma sessão que pode escrever no projeto, guarda o estado atual (se a opção estiver ligada).
      if (sessionSandbox === 'workspace-write' && !retryTempId) {
        const checkpoint = await autoCheckpoint(project.path, agentDisplayName(selectedSession?.agentId ?? provider), selectedSession?.agentId ?? provider);
        const checkpointId = checkpoint.checkpoint?.id;
        if (checkpointId) setLinesBySession((current) => ({ ...current, [tempId]: (current[tempId] ?? []).map((line) => (line.id === userLineId ? { ...line, checkpointId } : line)) }));
        const note = autoCheckpointNotice(checkpoint);
        if (note) setLinesBySession((current) => ({ ...current, [tempId]: [...(current[tempId] ?? []), { id: `checkpoint-${Date.now()}`, role: 'system', text: note }] }));
      }
      // Sem modo automático os argumentos seguem como antes. Acesso total nunca vai para um host SSH.
      const preferred = loadPreferences().agentPermissionMode;
      const mode = project.path.startsWith('ssh://') && preferred === 'full' ? 'auto' : preferred;
      const resuming = selectedSession && (selectedSession.externalSessionId || isTextStreamAgent(selectedSession.agentId)) && selectedSession.status !== 'running';
      const automatic = (resuming ? selectedSession.sandbox : loadPreferences().agentSandbox) === 'workspace-write' && mode !== 'ask';
      const level = EFFORT_AGENTS.has(resuming ? selectedSession.agentId : provider) ? effort : '';
      const sessionImages: string[] | undefined = imageArgs[0];
      const sessionPermissionMode: typeof mode | undefined = automatic ? mode : undefined;
      const sessionEffort: string | undefined = level || undefined;
      const startSession = () => {
        if (sessionEffort) return startAgentSession(project.path, provider as AgentProvider, requestText, loadPreferences().agentSandbox, approvalId, model || null, sessionImages ?? null, sessionPermissionMode ?? null, sessionEffort);
        if (sessionPermissionMode) return startAgentSession(project.path, provider as AgentProvider, requestText, loadPreferences().agentSandbox, approvalId, model || null, sessionImages ?? null, sessionPermissionMode);
        if (sessionImages) return startAgentSession(project.path, provider as AgentProvider, requestText, loadPreferences().agentSandbox, approvalId, model || null, sessionImages);
        return startAgentSession(project.path, provider as AgentProvider, requestText, loadPreferences().agentSandbox, approvalId, model || null);
      };
      const resumeSession = () => {
        if (!selectedSession) throw new Error('Não há sessão selecionada para retomar.');
        if (sessionEffort) return resumeAgentSession(project.path, selectedSession.id, requestText, selectedSession.sandbox as 'read-only' | 'workspace-write', approvalId, model || null, sessionImages ?? null, sessionPermissionMode ?? null, sessionEffort);
        if (sessionPermissionMode) return resumeAgentSession(project.path, selectedSession.id, requestText, selectedSession.sandbox as 'read-only' | 'workspace-write', approvalId, model || null, sessionImages ?? null, sessionPermissionMode);
        if (sessionImages) return resumeAgentSession(project.path, selectedSession.id, requestText, selectedSession.sandbox as 'read-only' | 'workspace-write', approvalId, model || null, sessionImages);
        return resumeAgentSession(project.path, selectedSession.id, requestText, selectedSession.sandbox as 'read-only' | 'workspace-write', approvalId, model || null);
      };
      const session = resuming
        ? await resumeSession()
        : await startSession();
      if (model) rememberModel(project.id, session.agentId, model);
      if (tempId !== session.id)
        setLinesBySession((current) => {
          const pending = current[tempId] ?? [];
          const rest = { ...current };
          delete rest[tempId];
          return { ...rest, [session.id]: [...(rest[session.id] ?? []), ...pending] };
        });
      // A fila acompanha a conversa quando ela ganha o ID definitivo.
      const from = selectedSession?.id ?? 'new';
      if (from !== session.id) setQueues((current) => {
        if (!current[from]?.length) return current;
        const { [from]: moved = [], ...rest } = current;
        return { ...rest, [session.id]: moved };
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
    if (!text || !canSendNow) return;
    const files = attachments;
    const message = replying ? formatReply(replying, text) : text;
    setReplying(null);
    setPrompt('');
    setAttachments([]);
    mediaAtt.clear();
    if (running) {
      const id = `queue-${Date.now()}-${Math.random()}`;
      setQueues((current) => ({ ...current, [queueKey]: [...(current[queueKey] ?? []), { id, text: message, files, images, tempId: '' }] }));
      return;
    }
    void send(message, files, images);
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
  const canSend = (Boolean(prompt.trim()) || mediaAtt.media.length > 0) && canSendNow;

  // Só segue sozinha quando a resposta termina bem; parar ou falhar deixa a fila esperando o usuário.
  useEffect(() => {
    const next = queue[0];
    if (!next || running || pendingWriteApproval || failedPrompt || !canSendNow) return;
    if (forced !== next.id && selectedSession?.status !== 'completed') return;
    setForced(null);
    setQueues((current) => ({ ...current, [queueKey]: (current[queueKey] ?? []).filter((item) => item.id !== next.id) }));
    void send(next.text, next.files, next.images);
  }, [queue, running, forced, selectedSession?.status, pendingWriteApproval, failedPrompt, canSendNow]);

  const sendQueuedNow = (id: string) => {
    setQueues((current) => {
      const list = current[queueKey] ?? [];
      return { ...current, [queueKey]: [...list.filter((item) => item.id === id), ...list.filter((item) => item.id !== id)] };
    });
    setForced(id);
    setFailedPrompt(null);
    setError('');
    if (selectedSession?.status === 'running') void stop();
  };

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
  const remoteProject = Boolean(project?.path.startsWith('ssh://'));
  const permissionButton = <PermissionMenu value={sandbox === 'read-only' ? 'read-only' : permissionMode} remote={remoteProject} onSelect={(next) => void setPermission(next)} />;
  const contextButton = <UsageMenu agentId={usageAgentId} agentName={agentDisplayName(usageAgentId)} status={usageStatus} />;

  return (
    <main className="cactos-chat-workspace chat-root" tabIndex={-1} onKeyDown={onChatKey} style={{ '--chat-font': `${view.fontSize}px`, '--chat-width': CHAT_WIDTHS[view.width].css } as React.CSSProperties}>

      <div className="chat-toolbar" role="toolbar" aria-label="Ações do chat">
        <button type="button" aria-label="Novo chat" title="Novo chat" onClick={() => newConversation()}><MessageSquarePlus size={15} aria-hidden /></button>
        {onContinueInTerminal && <button type="button" aria-label="Continuar no terminal" title={selectedSession ? (running ? 'Aguarde o agente terminar para continuar no terminal' : 'Continuar no terminal') : 'Envie uma mensagem para continuar no terminal'} disabled={!continueInTerminal} onClick={continueInTerminal}><SquareTerminal size={15} aria-hidden /></button>}
        {onToggleSplit && <button type="button" aria-label={split ? 'Fechar divisão' : 'Dividir à direita'} title={split ? 'Fechar divisão (⌘D)' : 'Dividir à direita (⌘D)'} aria-pressed={split} onClick={onToggleSplit}><SplitSquareVertical size={15} aria-hidden /></button>}
        <ChatViewMenu />
      </div>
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
            <ChatThread lines={chatLines} agentId={selectedSession?.agentId ?? provider} running={running} onOpenFile={setPreviewFile} onReply={replyTo} onRestore={project && !project.path.startsWith('ssh://') && !running ? (id) => void restoreBefore(id) : undefined} />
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
      {/* Os comandos morrem com o processo do agente, então só aparecem com a sessão em execução. */}
      {selectedSession?.status === 'running' && <BackgroundCommands commands={commandsBySession[selectedSession.id] ?? []} />}
      <MessageQueue
        items={queue.map((item) => ({ id: item.id, text: parseReply(item.text)?.body ?? item.text, images: item.images.length }))}
        running={running}
        onSend={sendQueuedNow}
        onRemove={(id) => setQueues((current) => ({ ...current, [queueKey]: (current[queueKey] ?? []).filter((item) => item.id !== id) }))}
      />
      <MediaPreviewDialog file={previewFile} onClose={() => setPreviewFile(null)} />
      <ChatComposer
        value={prompt}
        onChange={setPrompt}
        onSubmit={() => submit()}
        onStop={() => void stop()}
        onAttach={() => void attachFile()}
        projectPath={project?.path ?? null}
        commands={slashCommands}
        focusSignal={focusSignal}
        replyQuote={replying && <ReplyQuote author={replying.author} text={replying.text} onJump={() => jumpToLine(replying.lineId)} onCancel={() => setReplying(null)} />}
        onCancelReply={() => setReplying(null)}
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
        modelPicker={<ModelPicker projectId={project?.id} provider={provider} value={model} effort={EFFORT_AGENTS.has(provider) ? effort : null} onEffortChange={(next) => {
          setEffort(next);
          try { localStorage.setItem(effortKey(provider), next); } catch { /* preferência opcional */ }
        }} onChange={(next) => {
          setModel(next);
          rememberModel(project?.id, provider, next);
        }} />}
      />
    </main>
  );
}
