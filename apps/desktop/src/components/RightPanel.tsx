import { useEffect, useState } from 'react';
import {
  CodeXml,
  Crown,
  FolderTree,
  GitBranch,
  Maximize2,
  Minimize2,
  Paperclip,
  Plus,
  ScrollText,
  Send,
  SlidersHorizontal,
  SquareTerminal,
  Terminal,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import type { Project, Workspace } from '@workflow-ide/shared-types';
import { EditorPane } from './EditorPane';
import { FileExplorer } from './FileExplorer';
import { TerminalPane } from './TerminalPane';
import { GitPanel } from './GitPanel';
import { AgentsPanel } from './AgentsPanel';
import { loadEditorState } from '../lib/runtime';

export type RightTool =
  | 'code'
  | 'explorer'
  | 'terminal'
  | 'git'
  | 'agents'
  | 'logs'
  | 'inspector'
  | 'cli';

type RightPanelProps = {
  open: boolean;
  onClose: () => void;
  project: Project | null;
  workspace: Workspace | null;
  activeTool: RightTool;
  onToolChange: (tool: RightTool) => void;
};

type AgentMessage = {
  id: string;
  sender: string;
  recipient: string;
  tag: 'tarefa' | 'revisão' | 'erro' | 'info';
  code: string;
  time: string;
  text: string;
  attachment?: string;
};

const INITIAL_MESSAGES: AgentMessage[] = [
  {
    id: 'm1',
    sender: 'Claude Arquiteto',
    recipient: 'Todos',
    tag: 'tarefa',
    code: 'AUTH-1',
    time: '11:40',
    text: 'Dividi o módulo de autenticação em três tarefas.',
  },
  {
    id: 'm2',
    sender: 'Codex Backend',
    recipient: 'Claude Arquiteto',
    tag: 'revisão',
    code: 'AUTH-2',
    time: '11:41',
    text: 'Endpoints implementados. Solicitando revisão.',
  },
  {
    id: 'm3',
    sender: 'Gemini QA',
    recipient: 'Codex Backend',
    tag: 'erro',
    code: 'AUTH-3',
    time: '11:43',
    text: 'Identifiquei um teste falhando na renovação de sessão.',
    attachment: 'session.test.ts',
  },
  {
    id: 'm4',
    sender: 'Claude Arquiteto',
    recipient: 'Codex Backend',
    tag: 'tarefa',
    code: 'AUTH-3',
    time: '11:44',
    text: 'Solicitei correção ao Codex.',
  },
];

export function RightPanel({
  open,
  onClose,
  project,
  workspace,
  activeTool,
  onToolChange,
}: RightPanelProps) {
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [openFiles, setOpenFiles] = useState<string[]>([]);
  const [diffOriginal, setDiffOriginal] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [topologyMode, setTopologyMode] = useState<'leader' | 'collaborative' | 'independent'>('leader');
  const [agentFilter, setAgentFilter] = useState('all');
  const [messages, setMessages] = useState<AgentMessage[]>(INITIAL_MESSAGES);
  const [inputText, setInputText] = useState('');
  const [recipient, setRecipient] = useState('Todos');

  useEffect(() => {
    setActiveFile(null);
    setOpenFiles([]);
    setDiffOriginal(null);
  }, [project?.id]);

  useEffect(() => {
    let cancelled = false;
    setDiffOriginal(null);
    if (!workspace) {
      setActiveFile(null);
      setOpenFiles([]);
      setDiffOriginal(null);
      return () => {
        cancelled = true;
      };
    }

    void loadEditorState(workspace.id)
      .then((state) => {
        if (!cancelled && state) {
          setOpenFiles(state.openFiles ?? []);
          setActiveFile(state.activeFile ?? null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [workspace?.id]);

  const handleSelectFile = (path: string) => {
    if (!openFiles.includes(path)) {
      setOpenFiles((prev) => [...prev, path]);
    }
    setActiveFile(path);
    setDiffOriginal(null);
    onToolChange('code');
  };

  const handleCloseFile = (path: string) => {
    const next = openFiles.filter((f) => f !== path);
    setOpenFiles(next);
    if (activeFile === path) {
      setActiveFile(next.length ? next[next.length - 1] : null);
      setDiffOriginal(null);
    }
  };

  const handleSendMessage = () => {
    if (!inputText.trim()) return;
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const newMsg: AgentMessage = {
      id: `m_${Date.now()}`,
      sender: 'Você (Humano)',
      recipient,
      tag: 'info',
      code: 'USER',
      time: timeStr,
      text: inputText.trim(),
    };
    setMessages((prev) => [...prev, newMsg]);
    setInputText('');
  };

  if (!open) return null;

  const width = isExpanded ? '640px' : '400px';

  const filteredMessages = agentFilter === 'all'
    ? messages
    : messages.filter((m) => m.sender === agentFilter || m.recipient === agentFilter);

  return (
    <aside
      className="chrome-glass relative flex h-full shrink-0 flex-col border-l border-border transition-[width] duration-200"
      style={{ width }}
    >
      {/* 1. TOP HORIZONTAL TAB STRIP (exact 1:1 match to Lovable) */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-lg bg-background/40 p-0.5">
          <button
            onClick={() => onToolChange('code')}
            title="Code"
            aria-label="Code"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all duration-150 cursor-pointer ${
              activeTool === 'code'
                ? 'seg-active text-foreground [&>svg]:text-primary'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <CodeXml className="size-3.5" />
            {activeTool === 'code' && <span>Code</span>}
          </button>

          <button
            onClick={() => onToolChange('explorer')}
            title="Explorer"
            aria-label="Explorer"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all duration-150 cursor-pointer ${
              activeTool === 'explorer'
                ? 'seg-active text-foreground [&>svg]:text-primary'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <FolderTree className="size-3.5" />
            {activeTool === 'explorer' && <span>Explorer</span>}
          </button>

          <button
            onClick={() => onToolChange('terminal')}
            title="Terminal"
            aria-label="Terminal"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all duration-150 cursor-pointer ${
              activeTool === 'terminal'
                ? 'seg-active text-foreground [&>svg]:text-primary'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <Terminal className="size-3.5" />
            {activeTool === 'terminal' && <span>Terminal</span>}
          </button>

          <button
            onClick={() => onToolChange('git')}
            title="Git"
            aria-label="Git"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all duration-150 cursor-pointer ${
              activeTool === 'git'
                ? 'seg-active text-foreground [&>svg]:text-primary'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <GitBranch className="size-3.5" />
            {activeTool === 'git' && <span>Git</span>}
          </button>

          <button
            onClick={() => onToolChange('agents')}
            title="Agents"
            aria-label="Agents"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all duration-150 cursor-pointer ${
              activeTool === 'agents'
                ? 'seg-active text-foreground [&>svg]:text-primary'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <Users className="size-3.5" />
            <span>Agents</span>
          </button>

          <button
            onClick={() => onToolChange('logs')}
            title="Logs"
            aria-label="Logs"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all duration-150 cursor-pointer ${
              activeTool === 'logs'
                ? 'seg-active text-foreground [&>svg]:text-primary'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <ScrollText className="size-3.5" />
            {activeTool === 'logs' && <span>Logs</span>}
          </button>

          <button
            onClick={() => onToolChange('inspector')}
            title="Inspector"
            aria-label="Inspector"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all duration-150 cursor-pointer ${
              activeTool === 'inspector'
                ? 'seg-active text-foreground [&>svg]:text-primary'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <SlidersHorizontal className="size-3.5" />
            {activeTool === 'inspector' && <span>Inspector</span>}
          </button>

          <button
            onClick={() => onToolChange('cli')}
            title="Agent CLI"
            aria-label="Agent CLI"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all duration-150 cursor-pointer ${
              activeTool === 'cli'
                ? 'seg-active text-foreground [&>svg]:text-primary'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <SquareTerminal className="size-3.5" />
            {activeTool === 'cli' && <span>CLI</span>}
          </button>
        </div>

        {/* Expand & Close buttons */}
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          aria-label={isExpanded ? 'Recolher painel' : 'Expandir painel'}
          title={isExpanded ? 'Largura padrão' : 'Expandir painel'}
          className="rounded-md p-1.5 text-faint transition-colors hover:bg-hover hover:text-foreground cursor-pointer"
        >
          {isExpanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </button>

        <button
          onClick={onClose}
          aria-label="Fechar painel"
          title="Fechar painel"
          className="rounded-md p-1.5 text-faint transition-colors hover:bg-hover hover:text-foreground cursor-pointer"
        >
          <X className="size-3.5" />
        </button>
      </div>

      {/* 2. PANEL CONTENT */}
      <div className="min-h-0 flex-1 overflow-hidden flex flex-col">
        {/* AGENTS TAB (Default, 100% 1:1 match to Lovable) */}
        {activeTool === 'agents' && (
          <div className="flex h-full flex-col">
            {/* Topology Mode Segmented Control */}
            <div className="border-b border-border p-2.5">
              <div className="grid grid-cols-3 gap-1 rounded-md border border-border bg-background p-0.5">
                <button
                  onClick={() => setTopologyMode('leader')}
                  className={`flex items-center justify-center gap-1.5 rounded py-1 text-[11px] cursor-pointer transition-colors ${
                    topologyMode === 'leader' ? 'bg-card text-foreground font-medium' : 'text-faint hover:text-muted-foreground'
                  }`}
                >
                  <Crown className="size-3" />
                  Leader
                </button>
                <button
                  onClick={() => setTopologyMode('collaborative')}
                  className={`flex items-center justify-center gap-1.5 rounded py-1 text-[11px] cursor-pointer transition-colors ${
                    topologyMode === 'collaborative' ? 'bg-card text-foreground font-medium' : 'text-faint hover:text-muted-foreground'
                  }`}
                >
                  <Users className="size-3" />
                  Collaborative
                </button>
                <button
                  onClick={() => setTopologyMode('independent')}
                  className={`flex items-center justify-center gap-1.5 rounded py-1 text-[11px] cursor-pointer transition-colors ${
                    topologyMode === 'independent' ? 'bg-card text-foreground font-medium' : 'text-faint hover:text-muted-foreground'
                  }`}
                >
                  <User className="size-3" />
                  Independent
                </button>
              </div>
              <p className="mt-1.5 px-0.5 text-[10.5px] text-faint">
                {topologyMode === 'leader'
                  ? 'Um agente líder coordena os demais e responde ao nó anterior.'
                  : topologyMode === 'collaborative'
                    ? 'Agentes compartilham o contexto e trocam mensagens diretamente no bus de eventos.'
                    : 'Cada agente executa tarefas independentes sem mediação contínua.'}
              </p>
            </div>

            {/* Instâncias · 4 */}
            <div className="border-b border-border px-2.5 py-2">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="ide-label">Instâncias · 4</span>
                <button className="flex items-center gap-1 text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer">
                  <Plus className="size-3" />
                  Agente
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                <span className="group flex items-center gap-1.5 rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-warn animate-pulse-dot" />
                  Claude Arquiteto
                  <span className="text-faint">Planejando</span>
                  <button aria-label="Remover agente" className="hidden text-faint hover:text-foreground group-hover:inline cursor-pointer">
                    <Trash2 className="size-2.5" />
                  </button>
                </span>
                <span className="group flex items-center gap-1.5 rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-run animate-pulse-dot" />
                  Codex Backend
                  <span className="text-faint">Executando</span>
                  <button aria-label="Remover agente" className="hidden text-faint hover:text-foreground group-hover:inline cursor-pointer">
                    <Trash2 className="size-2.5" />
                  </button>
                </span>
                <span className="group flex items-center gap-1.5 rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground" />
                  Codex Frontend
                  <span className="text-faint">Aguardando</span>
                  <button aria-label="Remover agente" className="hidden text-faint hover:text-foreground group-hover:inline cursor-pointer">
                    <Trash2 className="size-2.5" />
                  </button>
                </span>
                <span className="group flex items-center gap-1.5 rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-err" />
                  Gemini QA
                  <span className="text-faint">Erro</span>
                  <button aria-label="Remover agente" className="hidden text-faint hover:text-foreground group-hover:inline cursor-pointer">
                    <Trash2 className="size-2.5" />
                  </button>
                </span>
              </div>
            </div>

            {/* Filter by agent */}
            <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-1.5 text-[11px]">
              <select
                aria-label="Filtrar por agente"
                value={agentFilter}
                onChange={(e) => setAgentFilter(e.target.value)}
                className="h-6 rounded border border-border bg-background px-1 outline-none text-foreground"
              >
                <option value="all">Todos os agentes</option>
                <option value="Claude Arquiteto">Claude Arquiteto</option>
                <option value="Codex Backend">Codex Backend</option>
                <option value="Gemini QA">Gemini QA</option>
              </select>
              <button disabled className="h-6 rounded border border-border px-2 disabled:opacity-40">
                Selecione um nó
              </button>
              <span className="ml-auto text-faint">{filteredMessages.length} msgs</span>
            </div>

            {/* Message Stream */}
            <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
              {filteredMessages.map((msg) => (
                <div key={msg.id} className="group">
                  <div className="mb-0.5 flex items-center gap-1.5 text-[10.5px]">
                    <span className="font-medium text-foreground">{msg.sender}</span>
                    <span className="text-faint">→ {msg.recipient}</span>
                    <span
                      className={`rounded border px-1 text-[9.5px] uppercase tracking-wide ${
                        msg.tag === 'erro'
                          ? 'border-err/40 text-err'
                          : 'border-border text-faint'
                      }`}
                    >
                      {msg.tag}
                    </span>
                    <span className="font-mono text-faint">{msg.code}</span>
                    <span className="ml-auto font-mono text-faint">{msg.time}</span>
                  </div>
                  <div className="rounded-md border px-2.5 py-1.5 text-[12px] leading-relaxed border-border bg-surface text-muted-foreground">
                    {msg.text}
                    {msg.attachment && (
                      <div className="mt-1.5 flex w-fit items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10.5px] text-faint">
                        <Paperclip className="size-2.5" />
                        {msg.attachment}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Bottom Message Input */}
            <div className="border-t border-border p-2">
              <div className="mb-1.5 flex items-center gap-1 text-[10.5px] text-faint">
                Para
                <select
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  className="h-5 rounded border border-border bg-background px-1 outline-none text-foreground"
                  aria-label="Destinatário"
                >
                  <option value="Todos">Todos</option>
                  <option value="Claude Arquiteto">Claude Arquiteto</option>
                  <option value="Codex Backend">Codex Backend</option>
                  <option value="Gemini QA">Gemini QA</option>
                </select>
                <span className="ml-auto">mensagens não são enviadas a nenhuma IA</span>
              </div>
              <div className="flex items-end gap-1.5 rounded-md border border-border bg-background p-1.5 focus-within:border-faint">
                <textarea
                  rows={1}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  placeholder="Mensagem para a sala de agentes…"
                  className="max-h-24 flex-1 resize-none bg-transparent px-1 text-[12px] outline-none placeholder:text-faint text-foreground"
                />
                <button
                  aria-label="Enviar"
                  onClick={handleSendMessage}
                  disabled={!inputText.trim()}
                  className="flex size-6 items-center justify-center rounded bg-primary text-primary-foreground disabled:opacity-40 cursor-pointer"
                >
                  <Send className="size-3" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* INSPECTOR TAB */}
        {activeTool === 'inspector' && (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-faint">
            <SlidersHorizontal className="size-8 mb-2 opacity-50" />
            <div className="text-xs font-medium text-foreground">Inspector</div>
            <p className="mt-1 text-[11px]">Selecione um nó no canvas para configurar.</p>
          </div>
        )}

        {/* CODE TAB */}
        {activeTool === 'code' && (
          <div className="h-full">
            <EditorPane
              project={project}
              filePath={activeFile}
              openFiles={openFiles}
              diffOriginal={diffOriginal}
              onSelectFile={handleSelectFile}
              onCloseFile={handleCloseFile}
              onExitDiff={() => setDiffOriginal(null)}
            />
          </div>
        )}

        {/* EXPLORER TAB */}
        {activeTool === 'explorer' && (
          <div className="h-full">
            <FileExplorer
              project={project}
              onOpenFile={handleSelectFile}
            />
          </div>
        )}

        {/* TERMINAL TAB */}
        {activeTool === 'terminal' && (
          <div className="h-full">
            <TerminalPane project={project} />
          </div>
        )}

        {/* GIT TAB */}
        {activeTool === 'git' && (
          <div className="h-full">
            <GitPanel
              project={project}
              onOpenDiff={(path, orig) => {
                setActiveFile(path);
                setDiffOriginal(orig);
                onToolChange('code');
              }}
            />
          </div>
        )}

        {/* LOGS TAB */}
        {activeTool === 'logs' && (
          <div className="flex h-full flex-col p-3 text-xs font-mono">
            <div className="ide-label mb-2">Logs de Execução Multiagente</div>
            <div className="flex-1 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-background/80 p-2 text-[11px] text-faint">
              <div><span className="text-ok">[11:40:02]</span> Início da topologia Leader no workspace ws_api</div>
              <div><span className="text-warn">[11:40:15]</span> Claude Arquiteto distribuiu 3 sub-tarefas para Codex e Gemini</div>
              <div><span className="text-ok">[11:41:00]</span> Codex Backend iniciou endpoints de autenticação</div>
              <div><span className="text-ok">[11:42:30]</span> Codex Frontend gerou componentes do formulário de login</div>
              <div><span className="text-err">[11:43:12]</span> Gemini QA detectou falha: session.test.ts (token expiry test)</div>
              <div><span className="text-warn">[11:44:00]</span> Claude Arquiteto acionou reexecução corretiva no Codex Backend</div>
            </div>
          </div>
        )}

        {/* CLI TAB (Real Tauri agent sessions) */}
        {activeTool === 'cli' && (
          <div className="h-full overflow-y-auto">
            <AgentsPanel project={project} />
          </div>
        )}
      </div>

      <div className="absolute inset-y-0 -left-0.5 w-1 cursor-col-resize hover:bg-primary/50" />
    </aside>
  );
}
