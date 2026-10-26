import { useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  AtSign,
  CheckSquare,
  FolderKanban,
  GitBranch,
  Globe2,
  ListTodo,
  Maximize2,
  Minimize2,
  NotebookPen,
  Send,
  Square,
  SquareTerminal,
  X,
} from 'lucide-react';
import type { PanelKind } from '@cactos-ide/shared-types';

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
    case 'external-task':
      return <ExternalTaskNodeCard data={data} id={id} onDelete={onDelete} />;
    case 'note':
    default:
      return <NoteNodeCard data={data} id={id} onDelete={onDelete} />;
  }
}

function ExternalTaskNodeCard({
  data,
  id,
  onDelete,
}: {
  data: Record<string, unknown>;
  id: string;
  onDelete?: (id: string) => void;
}) {
  const provider = String(data.provider ?? 'external');
  const title = String(data.title ?? 'Tarefa externa');
  const externalId = String(data.externalId ?? '');
  const status = String(data.status ?? 'unknown');
  const url = typeof data.externalUrl === 'string' ? data.externalUrl : null;
  return (
    <div className="group relative w-[300px] overflow-hidden rounded-xl border border-primary/40 bg-surface text-xs shadow-lg">
      <Handle type="target" position={Position.Left} className="react-flow__handle" />
      <div className="flex items-center gap-2 border-b border-border/40 px-3 py-2">
        <ListTodo className="size-3.5 text-primary" />
        <span className="font-medium text-foreground">{title}</span>
        {onDelete && (
          <button
            type="button"
            onClick={() => onDelete(id)}
            className="nodrag ml-auto rounded p-0.5 text-faint hover:bg-hover hover:text-foreground"
            title="Remover vínculo"
          >
            <X className="size-3" />
          </button>
        )}
      </div>
      <div className="space-y-1.5 p-3 text-[11px] text-muted-foreground">
        <div className="flex justify-between gap-2">
          <span>Origem</span>
          <span className="font-medium text-foreground">
            {provider} {externalId && `#${externalId}`}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span>Status</span>
          <span className="text-primary">{status}</span>
        </div>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="nodrag inline-flex text-primary hover:underline"
          >
            Abrir tarefa original
          </a>
        )}
        <button
          type="button"
          className="nodrag inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] text-foreground hover:bg-hover"
          title="Adicionar tarefa ao workflow ativo"
          onClick={(event) => {
            event.stopPropagation();
            window.dispatchEvent(
              new CustomEvent('cactos-ide:add-task-to-workflow', { detail: data }),
            );
          }}
        >
          <GitBranch className="size-3" /> Adicionar ao workflow
        </button>
      </div>
      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}

// 1. PROJECT NODE (Matching Lovable 100%)
function ProjectNodeCard({
  data,
  id,
  onDelete,
}: {
  data: Record<string, unknown>;
  id: string;
  onDelete?: (id: string) => void;
}) {
  const title = String(data.title ?? 'Projeto');
  const path = String(data.path ?? 'Caminho ainda não informado');
  const branch = String(data.branch ?? 'Não consultada');
  const files = String(data.files ?? 'Não consultados');

  return (
    <div className="group relative w-[220px] overflow-hidden rounded-xl border border-border/60 bg-surface text-xs shadow-[0_12px_30px_-20px_rgb(0_0_0/0.5)] transition-all duration-200 hover:-translate-y-px hover:border-border">
      <Handle type="target" position={Position.Left} className="react-flow__handle" />
      <div className="flex items-center gap-2 px-3 py-2.5">
        <div className="flex size-6 items-center justify-center rounded-lg bg-hover">
          <FolderKanban className="size-3.5 text-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-foreground">{title}</div>
          <div className="truncate text-[11px] text-faint">Project</div>
        </div>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            className="nodrag rounded p-0.5 text-faint opacity-0 transition-opacity hover:bg-hover hover:text-foreground group-hover:opacity-100 cursor-pointer"
            title="Remover"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      <div className="space-y-1 px-2.5 py-2 text-[11px]">
        <div className="flex justify-between gap-2">
          <span className="text-faint">Caminho</span>
          <span className="truncate text-muted-foreground font-mono text-[11px]">{path}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-faint">Branch</span>
          <span className="truncate text-muted-foreground font-mono text-[11px]">{branch}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-faint">Arquivos</span>
          <span className="truncate text-muted-foreground">{files}</span>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-border/70 px-2.5 py-1.5 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-1.5 shrink-0 rounded-full bg-faint" />
          Idle
        </span>
      </div>
      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}

// 2. AGENT NODE (Matching Lovable 100%)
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
  const title = String(data.title ?? 'Agente');
  const provider = typeof data.provider === 'string' ? data.provider : '';
  const subtitle = String(data.subtitle ?? (provider || 'Agente ainda não configurado'));

  const [size, setSize] = useState<AgentSize>((data.size as AgentSize) ?? 'standard');
  const [prompt, setPrompt] = useState('');

  const accentColorClass =
    provider === 'google'
      ? 'bg-tool-gemini'
      : provider === 'codex'
        ? 'bg-tool-codex'
        : provider === 'anthropic'
          ? 'bg-tool-claude'
          : 'bg-muted-foreground';

  const logoSrc =
    provider === 'google'
      ? '/logos/gemini.svg'
      : provider === 'codex'
        ? '/logos/openai_dark.svg'
        : provider === 'anthropic'
          ? '/logos/claude-ai-icon.svg'
          : null;

  const statusDotClass =
    data.status === 'running'
      ? 'bg-run animate-pulse-dot'
      : data.status === 'failed'
        ? 'bg-err'
        : data.status === 'completed'
          ? 'bg-ok'
          : 'bg-muted-foreground';

  const quickChips = ['Planejar a próxima tarefa', 'Revisar alterações', 'Escrever testes'];

  const handleSend = (textToSend?: string) => {
    const text = textToSend ?? prompt;
    if (!text.trim()) return;
    window.dispatchEvent(
      new CustomEvent('cactos-ide:open-agent-chat', {
        detail: { provider, prompt: text.trim() },
      }),
    );
    setPrompt('');
  };

  const widthClass =
    size === 'compact' ? 'w-[260px]' : size === 'expanded' ? 'w-[540px]' : 'w-[420px]';
  const heightClass =
    size === 'compact' ? 'h-[140px]' : size === 'expanded' ? 'h-[480px]' : 'h-[380px]';

  return (
    <div
      className={`group relative flex flex-col overflow-hidden rounded-2xl border border-border/60 bg-surface text-xs shadow-[0_24px_60px_-30px_rgb(0_0_0/0.6)] transition-[border-color,box-shadow,transform] duration-200 hover:border-border ${widthClass} ${heightClass}`}
    >
      <div
        className={`pointer-events-none absolute left-3 top-0 h-px w-8 rounded-full opacity-70 ${accentColorClass}`}
      />
      <Handle type="target" position={Position.Left} className="react-flow__handle" />

      {/* Header */}
      <div className="drag-handle flex cursor-grab items-center gap-2 border-b border-border/40 px-3 py-2 active:cursor-grabbing">
        <div className="flex size-6 shrink-0 items-center justify-center rounded border border-border bg-background">
          {logoSrc ? (
            <img
              alt={title}
              draggable={false}
              className="shrink-0 object-contain size-3.5"
              src={logoSrc ?? undefined}
            />
          ) : (
            <AtSign className="size-3.5 text-faint" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 truncate font-medium text-foreground">
            {title}
            <span className={`inline-block size-1.5 shrink-0 rounded-full ${statusDotClass}`} />
          </div>
          <div className="truncate text-[11px] text-faint">{subtitle}</div>
        </div>

        {/* Size buttons */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setSize('compact')}
            aria-label="Compacto"
            title="Compacto"
            className={`nodrag flex size-6 items-center justify-center rounded transition-colors cursor-pointer ${
              size === 'compact'
                ? 'bg-hover text-foreground'
                : 'text-faint hover:bg-hover hover:text-foreground'
            }`}
          >
            <Minimize2 className="size-3" />
          </button>
          <button
            type="button"
            onClick={() => setSize('standard')}
            aria-label="Padrão"
            title="Padrão"
            className={`nodrag flex size-6 items-center justify-center rounded transition-colors cursor-pointer ${
              size === 'standard'
                ? 'bg-hover text-foreground'
                : 'text-faint hover:bg-hover hover:text-foreground'
            }`}
          >
            <Square className="size-3" />
          </button>
          <button
            type="button"
            onClick={() => setSize('expanded')}
            aria-label="Expandido"
            title="Expandido"
            className={`nodrag flex size-6 items-center justify-center rounded transition-colors cursor-pointer ${
              size === 'expanded'
                ? 'bg-hover text-foreground'
                : 'text-faint hover:bg-hover hover:text-foreground'
            }`}
          >
            <Maximize2 className="size-3" />
          </button>
          {onDelete && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(id);
              }}
              aria-label="Fechar painel"
              title="Fechar painel"
              className="nodrag flex size-6 items-center justify-center rounded text-faint hover:bg-hover hover:text-foreground cursor-pointer"
            >
              <X className="size-3.5" />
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
          <div className="mt-2 flex items-center gap-1.5 text-[11px]">
            <span className="size-1.5 rounded-full bg-ok" />
            <span>Ocioso</span>
          </div>
        </div>
      ) : (
        <div className="nodrag nowheel flex min-h-0 flex-1 cursor-default flex-col">
          <div className="min-h-0 flex-1 select-text overflow-y-auto px-3 py-2 text-[12px]">
            <div className="flex h-full flex-col items-center justify-center gap-3 py-6 text-center text-faint">
              <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-background">
                {logoSrc ? (
                  <img
                    alt={title}
                    draggable={false}
                    className="shrink-0 object-contain size-5"
                    src={logoSrc}
                  />
                ) : (
                  <AtSign className="size-5 text-faint" />
                )}
              </div>
              <div>
                <div className="text-[13px] font-medium text-foreground">{title}</div>
                <div className="mt-0.5 text-[11px]">Inicie uma sessão real pela aba Chat.</div>
              </div>
              <div className="flex flex-wrap justify-center gap-1.5">
                {quickChips.map((chip) => (
                  <button
                    key={chip}
                    onClick={() => handleSend(chip)}
                    className="rounded-full border border-border px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-faint hover:text-foreground cursor-pointer active:scale-95"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Prompt Bar */}
          <div className="p-2 border-t border-border/40">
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
              <div className="flex items-center gap-1 px-1.5 pb-1.5">
                <div className="flex-1" />
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={!prompt.trim()}
                  className="flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[11px] text-primary-foreground disabled:opacity-40 transition-all cursor-pointer"
                >
                  <Send className="size-3" />
                  Enviar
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

// 3. TERMINAL NODE (Matching Lovable 100%)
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
  const cwd = String(data.cwd ?? data.projectPath ?? 'Diretório do projeto');
  const shell = String(data.shell ?? 'Shell nativo');

  return (
    <div className="group relative flex h-[320px] w-[520px] flex-col overflow-hidden rounded-2xl border border-border/60 bg-surface text-xs shadow-[0_24px_60px_-30px_rgb(0_0_0/0.6)] transition-[border-color,box-shadow,transform] duration-200 hover:border-border">
      <div className="pointer-events-none absolute left-3 top-0 h-px w-8 rounded-full opacity-70 bg-tool-terminal" />
      <Handle type="target" position={Position.Left} className="react-flow__handle" />

      <div className="drag-handle flex cursor-grab items-center gap-2 px-3 py-2 active:cursor-grabbing border-b border-border/40">
        <SquareTerminal className="size-3.5 text-tool-terminal" />
        <div className="min-w-0 flex-1 truncate">
          <span className="font-medium text-foreground">{title}</span>
          <span className="ml-1.5 text-[11px] text-faint">
            {shell} · {cwd}
          </span>
        </div>
        <span className="inline-block size-1.5 shrink-0 rounded-full bg-faint" />
        <button
          type="button"
          aria-label="Maximizar"
          title="Maximizar"
          className="nodrag flex size-6 items-center justify-center rounded text-faint hover:bg-hover hover:text-foreground cursor-pointer"
        >
          <Maximize2 className="size-3" />
        </button>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            aria-label="Fechar"
            title="Fechar"
            className="nodrag flex size-6 items-center justify-center rounded text-faint hover:bg-hover hover:text-foreground cursor-pointer"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      <div className="nodrag nowheel flex min-h-0 flex-1 cursor-default flex-col">
        <div
          className="flex min-h-0 flex-1 items-center justify-center bg-background px-3 py-2 text-center"
          style={{ fontSize: '11px' }}
        >
          <div className="max-w-[280px] text-faint">
            Abra o modo Terminal para iniciar uma sessão PTY real neste workspace.
          </div>
        </div>
      </div>

      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}

// 4. GIT NODE (Matching Lovable 100%)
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
  const branch = String(data.branch ?? 'Não consultada');
  const pending = String(data.pending ?? 'Não consultadas');
  const lastCommit = String(data.lastCommit ?? 'Não consultado');

  return (
    <div className="group relative w-[220px] overflow-hidden rounded-xl border border-border/60 bg-surface text-xs shadow-[0_12px_30px_-20px_rgb(0_0_0/0.5)] transition-all duration-200 hover:-translate-y-px hover:border-border">
      <Handle type="target" position={Position.Left} className="react-flow__handle" />
      <div className="flex items-center gap-2 px-3 py-2.5">
        <div className="flex size-6 items-center justify-center rounded-lg bg-hover">
          <GitBranch className="size-3.5 text-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-foreground">{title}</div>
          <div className="truncate text-[11px] text-faint">Git</div>
        </div>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            className="nodrag rounded p-0.5 text-faint opacity-0 transition-opacity hover:bg-hover hover:text-foreground group-hover:opacity-100 cursor-pointer"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      <div className="space-y-1 px-2.5 py-2 text-[11px]">
        <div className="flex justify-between gap-2">
          <span className="text-faint">Branch</span>
          <span className="truncate text-muted-foreground font-mono text-[11px]">{branch}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-faint">Pendentes</span>
          <span className="truncate text-muted-foreground">{pending}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-faint">Último</span>
          <span className="truncate text-muted-foreground font-mono text-[11px]">
            {lastCommit}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-border/70 px-2.5 py-1.5 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-1.5 shrink-0 rounded-full bg-faint" />
          Idle
        </span>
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
  const [content, setContent] = useState(String(data.description ?? ''));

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
            className="nodrag ml-auto rounded p-0.5 text-faint hover:bg-hover hover:text-foreground cursor-pointer"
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
  const [items, setItems] = useState<Array<{ id: number; text: string; done: boolean }>>([]);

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
        <span className="ml-auto font-mono text-[11px] text-faint">
          {items.filter((i) => i.done).length}/{items.length}
        </span>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            className="nodrag rounded p-0.5 text-faint hover:bg-hover hover:text-foreground cursor-pointer"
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
              className={`size-3.5 rounded border flex items-center justify-center ${
                item.done ? 'bg-primary border-primary text-primary-foreground' : 'border-border'
              }`}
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
  const url = String(data.url ?? 'URL ainda não configurada');

  return (
    <div className="group relative flex h-[340px] w-[480px] flex-col overflow-hidden rounded-2xl border border-border/60 bg-surface text-xs shadow-lg transition-all duration-200 hover:border-border">
      <div className="pointer-events-none absolute left-3 top-0 h-px w-8 rounded-full opacity-70 bg-tool-browser" />
      <Handle type="target" position={Position.Left} className="react-flow__handle" />

      <div className="drag-handle flex cursor-grab items-center gap-2 border-b border-border/40 bg-background/50 px-3 py-2 active:cursor-grabbing">
        <Globe2 className="size-3.5 text-tool-browser" />
        <span className="font-medium text-foreground">{title}</span>
        <div className="flex-1 rounded border border-border/60 bg-background px-2 py-0.5 font-mono text-[11px] text-muted-foreground truncate">
          {url}
        </div>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            className="nodrag rounded p-0.5 text-faint hover:bg-hover hover:text-foreground cursor-pointer"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      <div className="nodrag nowheel flex flex-1 items-center justify-center bg-background/30 p-4 text-center text-faint">
        <div>
          <Globe2 className="mx-auto size-8 text-faint/50" />
          <p className="mt-2 text-xs text-muted-foreground">Pré-visualização da Aplicação</p>
          <span className="text-[11px] text-faint">{url}</span>
        </div>
      </div>

      <Handle type="source" position={Position.Right} className="react-flow__handle" />
    </div>
  );
}
