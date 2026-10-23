import { useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Bot,
  CheckSquare,
  FolderKanban,
  GitBranch,
  GitCommit,
  Globe2,
  ListTodo,
  Maximize2,
  Minimize2,
  NotebookPen,
  Paperclip,
  Send,
  Square,
  SquareTerminal,
  X,
} from 'lucide-react';
import type { PanelKind } from '@workflow-ide/shared-types';

export function CanvasNode({ data, id }: NodeProps) {
  const kind = (data.kind as PanelKind | 'project') ?? 'agent';
  const onDelete = data.onDelete as ((nodeId: string) => void) | undefined;

  switch (kind) {
    case 'project':
      return <ProjectNodeCard data={data} id={id} onDelete={onDelete} />;
    case 'agent':
      return <AgentNodeCard data={data} id={id} onDelete={onDelete} />;
    case 'terminal':
      return <TerminalNodeCard data={data} id={id} onDelete={onDelete} />;
    case 'git':
      return <GitNodeCard data={data} id={id} onDelete={onDelete} />;
    case 'browser':
      return <BrowserNodeCard data={data} id={id} onDelete={onDelete} />;
    case 'tasks':
      return <TasksNodeCard data={data} id={id} onDelete={onDelete} />;
    case 'note':
    default:
      return <NoteNodeCard data={data} id={id} onDelete={onDelete} />;
  }
}

// 1. PROJECT NODE
function ProjectNodeCard({
  data,
  id,
  onDelete,
}: {
  data: Record<string, unknown>;
  id: string;
  onDelete?: (id: string) => void;
}) {
  const title = String(data.title ?? 'Sistema Financeiro');
  const path = String(data.path ?? data.description ?? '/local/sistema-financeiro');

  return (
    <div className="group relative w-[220px] overflow-hidden rounded-xl border border-border/60 bg-surface text-xs shadow-[0_12px_30px_-20px_rgb(0_0_0/0.5)] transition-all duration-200 hover:-translate-y-px hover:border-border">
      <Handle type="target" position={Position.Left} className="react-flow__handle" />
      <div className="flex items-center gap-2 px-3 py-2.5">
        <div className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-hover text-foreground">
          <FolderKanban className="size-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-foreground">{title}</div>
          <div className="truncate font-mono text-[10px] text-faint">main · 12 arquivos</div>
        </div>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            className="nodrag rounded p-0.5 text-faint hover:bg-hover hover:text-foreground"
            title="Remover"
          >
            <X className="size-3" />
          </button>
        )}
      </div>
      <div className="border-t border-border/40 bg-background/50 px-3 py-1.5 font-mono text-[10px] text-faint flex items-center justify-between">
        <span className="truncate">{path}</span>
        <span className="size-1.5 rounded-full bg-ok" title="Ativo" />
      </div>
      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}

// 2. AGENT NODE
type AgentSize = 'compact' | 'standard' | 'expanded';

function AgentNodeCard({
  data,
  id,
  onDelete,
}: {
  data: Record<string, unknown>;
  id: string;
  onDelete?: (id: string) => void;
}) {
  const title = String(data.title ?? 'Claude Arquiteto');
  const provider = (data.provider as string) ?? (title.toLowerCase().includes('gemini') ? 'google' : title.toLowerCase().includes('codex') ? 'codex' : 'anthropic');
  const model = String(data.model ?? (provider === 'google' ? 'gemini-2.5-pro' : provider === 'codex' ? 'codex-davinci' : 'claude-3-7-sonnet'));
  const role = String(data.role ?? (title.toLowerCase().includes('qa') ? 'QA' : title.toLowerCase().includes('backend') ? 'Backend' : 'Arquiteto'));
  const [size, setSize] = useState<AgentSize>((data.size as AgentSize) ?? 'standard');
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<Array<{ sender: string; text: string }>>([
    ...(Array.isArray(data.initialMessages) ? (data.initialMessages as Array<{ sender: string; text: string }>) : []),
  ]);

  const accentColorClass =
    provider === 'google' ? 'bg-tool-gemini' : provider === 'codex' ? 'bg-tool-codex' : 'bg-tool-claude';

  const logoSrc =
    provider === 'google'
      ? '/logos/gemini.svg'
      : provider === 'anthropic' || title.toLowerCase().includes('claude')
        ? '/logos/claude-ai-icon.svg'
        : null;

  const quickChips = [
    'Planejar a próxima tarefa',
    'Revisar alterações',
    'Escrever testes',
    'Implementar',
  ];

  const handleSend = (textToSend?: string) => {
    const text = textToSend ?? prompt;
    if (!text.trim()) return;
    setMessages((prev) => [
      ...prev,
      { sender: 'Você', text: text.trim() },
      { sender: title, text: `Processando "${text.trim()}": analisando workspace e executando tarefas pertinentes.` },
    ]);
    setPrompt('');
  };

  const widthClass = size === 'compact' ? 'w-[260px]' : size === 'expanded' ? 'w-[540px]' : 'w-[420px]';
  const heightClass = size === 'compact' ? 'h-[140px]' : size === 'expanded' ? 'h-[480px]' : 'h-[380px]';

  return (
    <div
      className={`group relative flex flex-col overflow-hidden rounded-2xl border border-border/60 bg-surface text-xs shadow-[0_24px_60px_-30px_rgb(0_0_0/0.6)] transition-all duration-200 hover:border-border ${widthClass} ${heightClass}`}
    >
      {/* Top accent line */}
      <div className={`pointer-events-none absolute left-3 top-0 h-px w-8 rounded-full opacity-70 ${accentColorClass}`} />

      <Handle type="target" position={Position.Left} className="react-flow__handle" />

      {/* Header */}
      <div className="drag-handle flex cursor-grab items-center gap-2 border-b border-border/40 px-3 py-2 active:cursor-grabbing">
        <div className="flex size-6 shrink-0 items-center justify-center rounded border border-border bg-background">
          {logoSrc ? (
            <img src={logoSrc} alt={title} className="size-3.5 object-contain" />
          ) : (
            <Bot className="size-3.5 text-foreground" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 truncate font-medium text-foreground">
            {title}
            <span className="inline-block size-1.5 shrink-0 rounded-full bg-ok" />
          </div>
          <div className="truncate text-[10px] text-faint">
            {model} · {role}
          </div>
        </div>

        {/* Size buttons */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setSize('compact')}
            aria-label="Compacto"
            className={`nodrag flex size-5 items-center justify-center rounded transition-colors ${size === 'compact' ? 'bg-hover text-foreground' : 'text-faint hover:bg-hover hover:text-foreground'}`}
            title="Compacto"
          >
            <Minimize2 className="size-2.5" />
          </button>
          <button
            type="button"
            onClick={() => setSize('standard')}
            aria-label="Padrão"
            className={`nodrag flex size-5 items-center justify-center rounded transition-colors ${size === 'standard' ? 'bg-hover text-foreground' : 'text-faint hover:bg-hover hover:text-foreground'}`}
            title="Padrão"
          >
            <Square className="size-2.5" />
          </button>
          <button
            type="button"
            onClick={() => setSize('expanded')}
            aria-label="Expandido"
            className={`nodrag flex size-5 items-center justify-center rounded transition-colors ${size === 'expanded' ? 'bg-hover text-foreground' : 'text-faint hover:bg-hover hover:text-foreground'}`}
            title="Expandido"
          >
            <Maximize2 className="size-2.5" />
          </button>
          {onDelete && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(id);
              }}
              aria-label="Fechar"
              className="nodrag flex size-5 items-center justify-center rounded text-faint hover:bg-hover hover:text-foreground"
              title="Fechar painel"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      {size === 'compact' ? (
        <div className="flex flex-1 flex-col justify-center px-3 py-2 text-faint">
          <p className="line-clamp-2 text-[11px] text-muted-foreground">
            Pronto para receber instruções. Conectado ao workspace.
          </p>
          <div className="mt-2 flex items-center gap-1.5 text-[10px]">
            <span className="size-1.5 rounded-full bg-ok" />
            <span>Ocioso</span>
          </div>
        </div>
      ) : (
        <div className="nodrag nowheel flex min-h-0 flex-1 cursor-default flex-col">
          <div className="min-h-0 flex-1 select-text overflow-y-auto px-3 py-2 text-[11.5px]">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2.5 py-4 text-center text-faint">
                <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-background shadow-inner">
                  {logoSrc ? (
                    <img src={logoSrc} alt={title} className="size-5 object-contain" />
                  ) : (
                    <Bot className="size-5 text-foreground" />
                  )}
                </div>
                <div>
                  <div className="text-[12.5px] font-medium text-foreground">{title}</div>
                  <div className="mt-0.5 text-[10.5px]">Pronto para trabalhar · agente autônomo</div>
                </div>
                <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                  {quickChips.map((chip) => (
                    <button
                      key={chip}
                      onClick={() => handleSend(chip)}
                      className="rounded-full border border-border bg-card/60 px-2.5 py-1 text-[10.5px] text-muted-foreground transition-colors hover:border-faint hover:text-foreground active:scale-95"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {messages.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg p-2 ${msg.sender === 'Você' ? 'bg-hover/60 ml-4 text-foreground' : 'bg-background/80 mr-4 border border-border/50 text-muted-foreground'}`}
                  >
                    <div className="text-[10px] font-medium text-faint">{msg.sender}</div>
                    <div className="mt-1 text-[11.5px] leading-relaxed">{msg.text}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Prompt Bar */}
          <div className="border-t border-border/40 p-2 bg-surface/50">
            <div className="rounded-lg border border-border bg-background transition-colors focus-within:border-faint">
              <textarea
                rows={size === 'expanded' ? 3 : 2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={`Pergunte a ${title}…`}
                className="block w-full resize-none bg-transparent px-2.5 pt-2 text-[12px] text-foreground outline-none placeholder:text-faint"
              />
              <div className="flex items-center justify-between px-1.5 pb-1.5">
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    className="rounded p-1 text-faint transition-colors hover:bg-hover hover:text-foreground"
                    title="Anexar arquivo"
                  >
                    <Paperclip className="size-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={!prompt.trim()}
                  className="flex size-6 items-center justify-center rounded bg-primary text-primary-foreground transition-all hover:bg-primary/90 disabled:opacity-30 disabled:pointer-events-none"
                  title="Enviar"
                >
                  <Send className="size-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}

// 3. TERMINAL NODE
function TerminalNodeCard({
  data,
  id,
  onDelete,
}: {
  data: Record<string, unknown>;
  id: string;
  onDelete?: (id: string) => void;
}) {
  const title = String(data.title ?? 'Terminal');
  const [command, setCommand] = useState('');
  const [lines, setLines] = useState<string[]>([
    'Workflow IDE runtime v0.1.0-proto',
    '$ pnpm test',
    '✓ 14 testes executados com sucesso (1.8s)',
  ]);

  const handleCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim()) return;
    setLines((prev) => [...prev, `❯ ${command.trim()}`, `Executado: ${command.trim()}`]);
    setCommand('');
  };

  return (
    <div className="group relative flex h-[320px] w-[520px] flex-col overflow-hidden rounded-2xl border border-border/60 bg-[#0d0f13] text-xs shadow-[0_24px_60px_-30px_rgb(0_0_0/0.6)] transition-all duration-200 hover:border-border">
      <div className="pointer-events-none absolute left-3 top-0 h-px w-8 rounded-full opacity-70 bg-tool-terminal" />
      <Handle type="target" position={Position.Left} className="react-flow__handle" />

      <div className="drag-handle flex cursor-grab items-center gap-2 border-b border-border/50 bg-[#12151b] px-3 py-2 active:cursor-grabbing">
        <SquareTerminal className="size-3.5 text-tool-terminal" />
        <span className="font-mono font-medium text-foreground">{title}</span>
        <span className="text-[10px] text-faint">zsh · local</span>
        <div className="ml-auto flex items-center gap-1">
          {onDelete && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(id);
              }}
              className="nodrag rounded p-0.5 text-faint hover:bg-hover hover:text-foreground"
              title="Fechar terminal"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </div>

      <div className="nodrag nowheel flex flex-1 flex-col overflow-hidden p-3 font-mono text-[11px] leading-relaxed text-muted-foreground select-text">
        <div className="flex-1 overflow-y-auto space-y-1">
          {lines.map((l, i) => (
            <div key={i} className={l.startsWith('❯') ? 'text-foreground font-semibold' : ''}>
              {l}
            </div>
          ))}
        </div>
        <form onSubmit={handleCommandSubmit} className="mt-2 flex items-center gap-1.5 border-t border-border/30 pt-2">
          <span className="text-tool-terminal font-bold">❯</span>
          <input
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="Digite um comando..."
            className="flex-1 bg-transparent text-foreground outline-none font-mono text-[11px] placeholder:text-faint"
          />
        </form>
      </div>

      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}

// 4. GIT NODE
function GitNodeCard({
  data,
  id,
  onDelete,
}: {
  data: Record<string, unknown>;
  id: string;
  onDelete?: (id: string) => void;
}) {
  const title = String(data.title ?? 'Git');
  const branch = String(data.branch ?? 'main');

  return (
    <div className="group relative w-[280px] overflow-hidden rounded-xl border border-border/60 bg-surface text-xs shadow-lg transition-all duration-200 hover:border-border">
      <div className="pointer-events-none absolute left-3 top-0 h-px w-8 rounded-full opacity-70 bg-tool-git" />
      <Handle type="target" position={Position.Left} className="react-flow__handle" />

      <div className="drag-handle flex cursor-grab items-center gap-2 border-b border-border/40 px-3 py-2 active:cursor-grabbing">
        <GitBranch className="size-3.5 text-tool-git" />
        <span className="font-medium text-foreground">{title}</span>
        <span className="rounded bg-hover px-1.5 py-0.2 font-mono text-[10px] text-faint">{branch}</span>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            className="nodrag ml-auto rounded p-0.5 text-faint hover:bg-hover hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      <div className="p-3 space-y-2">
        <div className="flex items-center justify-between text-muted-foreground text-[11px]">
          <span>Alterações pendentes</span>
          <span className="rounded bg-ok/20 px-1.5 font-mono text-[10px] text-ok">3 arquivos</span>
        </div>
        <div className="rounded border border-border/50 bg-background/60 p-2 text-[10.5px] text-faint font-mono">
          <div className="text-foreground flex items-center gap-1 font-medium">
            <GitCommit className="size-3 text-tool-git" />
            feat: sincronização Lovable UI
          </div>
          <div className="mt-1">há 5 min por Yago Santana</div>
        </div>
      </div>

      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}

// 5. NOTE NODE
function NoteNodeCard({
  data,
  id,
  onDelete,
}: {
  data: Record<string, unknown>;
  id: string;
  onDelete?: (id: string) => void;
}) {
  const title = String(data.title ?? 'Nota Técnica');
  const [content, setContent] = useState(String(data.description ?? 'Arquitetura e requisitos do módulo...'));

  return (
    <div className="group relative w-[260px] overflow-hidden rounded-xl border border-border/60 bg-surface text-xs shadow-lg transition-all duration-200 hover:border-border">
      <div className="pointer-events-none absolute left-3 top-0 h-px w-8 rounded-full opacity-70 bg-tool-note" />
      <Handle type="target" position={Position.Left} className="react-flow__handle" />

      <div className="drag-handle flex cursor-grab items-center gap-2 border-b border-border/40 px-3 py-2 active:cursor-grabbing">
        <NotebookPen className="size-3.5 text-tool-note" />
        <span className="font-medium text-foreground truncate">{title}</span>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            className="nodrag ml-auto rounded p-0.5 text-faint hover:bg-hover hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      <div className="p-2.5">
        <textarea
          rows={3}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          className="nodrag nowheel w-full resize-none bg-transparent text-[11px] text-muted-foreground outline-none leading-relaxed"
        />
      </div>

      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}

// 6. TASKS NODE
function TasksNodeCard({
  data,
  id,
  onDelete,
}: {
  data: Record<string, unknown>;
  id: string;
  onDelete?: (id: string) => void;
}) {
  const title = String(data.title ?? 'Tarefas');
  const [items, setItems] = useState([
    { id: 1, text: 'Definir endpoints de autenticação', done: true },
    { id: 2, text: 'Configurar middleware de sessão', done: false },
    { id: 3, text: 'Escrever suíte de testes E2E', done: false },
  ]);

  const toggle = (taskId: number) => {
    setItems((prev) => prev.map((t) => (t.id === taskId ? { ...t, done: !t.done } : t)));
  };

  return (
    <div className="group relative w-[280px] overflow-hidden rounded-xl border border-border/60 bg-surface text-xs shadow-lg transition-all duration-200 hover:border-border">
      <div className="pointer-events-none absolute left-3 top-0 h-px w-8 rounded-full opacity-70 bg-tool-board" />
      <Handle type="target" position={Position.Left} className="react-flow__handle" />

      <div className="drag-handle flex cursor-grab items-center gap-2 border-b border-border/40 px-3 py-2 active:cursor-grabbing">
        <ListTodo className="size-3.5 text-tool-board" />
        <span className="font-medium text-foreground">{title}</span>
        <span className="ml-auto font-mono text-[10px] text-faint">
          {items.filter((i) => i.done).length}/{items.length}
        </span>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            className="nodrag rounded p-0.5 text-faint hover:bg-hover hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      <div className="nodrag nowheel p-2 space-y-1.5">
        {items.map((item) => (
          <div
            key={item.id}
            onClick={() => toggle(item.id)}
            className="flex items-center gap-2 rounded px-1.5 py-1 cursor-pointer hover:bg-hover transition-colors"
          >
            <div
              className={`size-3.5 rounded border flex items-center justify-center ${item.done ? 'bg-primary border-primary text-primary-foreground' : 'border-border'}`}
            >
              {item.done && <CheckSquare className="size-2.5" />}
            </div>
            <span
              className={`text-[11px] truncate ${item.done ? 'line-through text-faint' : 'text-foreground'}`}
            >
              {item.text}
            </span>
          </div>
        ))}
      </div>

      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}

// 7. BROWSER NODE
function BrowserNodeCard({
  data,
  id,
  onDelete,
}: {
  data: Record<string, unknown>;
  id: string;
  onDelete?: (id: string) => void;
}) {
  const title = String(data.title ?? 'Navegador');
  const url = String(data.url ?? 'http://localhost:3000');

  return (
    <div className="group relative flex h-[340px] w-[480px] flex-col overflow-hidden rounded-2xl border border-border/60 bg-surface text-xs shadow-lg transition-all duration-200 hover:border-border">
      <div className="pointer-events-none absolute left-3 top-0 h-px w-8 rounded-full opacity-70 bg-tool-browser" />
      <Handle type="target" position={Position.Left} className="react-flow__handle" />

      <div className="drag-handle flex cursor-grab items-center gap-2 border-b border-border/40 bg-background/50 px-3 py-2 active:cursor-grabbing">
        <Globe2 className="size-3.5 text-tool-browser" />
        <span className="font-medium text-foreground">{title}</span>
        <div className="flex-1 rounded border border-border/60 bg-background px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground truncate">
          {url}
        </div>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            className="nodrag rounded p-0.5 text-faint hover:bg-hover hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      <div className="nodrag nowheel flex flex-1 items-center justify-center bg-background/30 p-4 text-center text-faint">
        <div>
          <Globe2 className="mx-auto size-8 text-faint/50" />
          <p className="mt-2 text-xs text-muted-foreground">Pré-visualização da Aplicação</p>
          <span className="text-[10px] text-faint">{url}</span>
        </div>
      </div>

      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}
