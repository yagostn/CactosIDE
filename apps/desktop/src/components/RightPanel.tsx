import { useEffect, useState } from 'react';
import {
  CodeXml,
  Crown,
  FolderTree,
  GitBranch,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
  SquareTerminal,
  Terminal,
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
import { NotesPane } from './NotesPane';
import { TasksPane } from './TasksPane';
import { BrowserPane } from './BrowserPane';
import { loadEditorState } from '../lib/runtime';

export type RightTool =
  | 'overview'
  | 'editor'
  | 'explorer'
  | 'terminal'
  | 'git'
  | 'inspector'
  | 'agents'
  | 'browser'
  | 'notes'
  | 'tasks';

type RightPanelProps = {
  open: boolean;
  onClose: () => void;
  project: Project | null;
  workspace: Workspace | null;
  activeTool: RightTool;
  onToolChange: (tool: RightTool) => void;
};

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
    onToolChange('editor');
  };

  const handleCloseFile = (path: string) => {
    const next = openFiles.filter((f) => f !== path);
    setOpenFiles(next);
    if (activeFile === path) {
      setActiveFile(next.length ? next[next.length - 1] : null);
      setDiffOriginal(null);
    }
  };

  if (!open) return null;

  const width = isExpanded ? '640px' : '400px';

  return (
    <aside
      className="chrome-glass relative flex h-full shrink-0 flex-col border-l border-border transition-[width] duration-200"
      style={{ width }}
    >
      {/* Top horizontal tab strip */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-lg bg-background/40 p-0.5">
          <button
            onClick={() => onToolChange('editor')}
            title="Editor (Code)"
            aria-label="Code"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all cursor-pointer ${
              activeTool === 'editor'
                ? 'bg-card text-foreground font-medium shadow-sm'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <CodeXml className="size-3.5" />
            <span className="hidden sm:inline">Code</span>
          </button>

          <button
            onClick={() => onToolChange('explorer')}
            title="Arquivos (Explorer)"
            aria-label="Explorer"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all cursor-pointer ${
              activeTool === 'explorer'
                ? 'bg-card text-foreground font-medium shadow-sm'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <FolderTree className="size-3.5" />
            <span className="hidden sm:inline">Files</span>
          </button>

          <button
            onClick={() => onToolChange('terminal')}
            title="Terminal"
            aria-label="Terminal"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all cursor-pointer ${
              activeTool === 'terminal'
                ? 'bg-card text-foreground font-medium shadow-sm'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <Terminal className="size-3.5" />
            <span className="hidden sm:inline">Term</span>
          </button>

          <button
            onClick={() => onToolChange('git')}
            title="Git"
            aria-label="Git"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all cursor-pointer ${
              activeTool === 'git'
                ? 'bg-card text-foreground font-medium shadow-sm'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <GitBranch className="size-3.5" />
            <span className="hidden sm:inline">Git</span>
          </button>

          <button
            onClick={() => onToolChange('inspector')}
            title="Inspetor de Topologia"
            aria-label="Inspector"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all cursor-pointer ${
              activeTool === 'inspector'
                ? 'bg-card text-foreground font-medium shadow-sm'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <SlidersHorizontal className="size-3.5" />
            <span className="hidden sm:inline">Topologia</span>
          </button>

          <button
            onClick={() => onToolChange('agents')}
            title="Agent CLI & Permissões"
            aria-label="Agent CLI"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11.5px] transition-all cursor-pointer ${
              activeTool === 'agents'
                ? 'bg-card text-foreground font-medium shadow-sm'
                : 'text-faint hover:bg-hover/60 hover:text-foreground'
            }`}
          >
            <SquareTerminal className="size-3.5" />
            <span className="hidden sm:inline">CLI</span>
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

      {/* Panel Content */}
      <div className="min-h-0 flex-1 overflow-hidden flex flex-col">
        {activeTool === 'inspector' && (
          <div className="flex h-full flex-col overflow-y-auto">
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

            {/* Instâncias */}
            <div className="border-b border-border px-2.5 py-2">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="ide-label">Instâncias · 4</span>
              </div>
              <div className="flex flex-wrap gap-1">
                <span className="group flex items-center gap-1.5 rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-warn animate-pulse-dot" />
                  Claude Arquiteto
                  <span className="text-faint">Planejando</span>
                </span>
                <span className="group flex items-center gap-1.5 rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-run animate-pulse-dot" />
                  Codex Backend
                  <span className="text-faint">Executando</span>
                </span>
                <span className="group flex items-center gap-1.5 rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground" />
                  Codex Frontend
                  <span className="text-faint">Aguardando</span>
                </span>
                <span className="group flex items-center gap-1.5 rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-ok" />
                  Gemini QA
                  <span className="text-faint">Pronto</span>
                </span>
              </div>
            </div>

            {/* Permissões & Sandbox resumo */}
            <div className="p-3 space-y-2 text-xs text-muted-foreground">
              <div className="ide-label">Segurança do Workspace</div>
              <div className="rounded-lg border border-border bg-background/60 p-2.5 text-[11px] space-y-1">
                <div className="flex items-center justify-between">
                  <span>Modo de execução:</span>
                  <strong className="text-foreground">Supervisionado</strong>
                </div>
                <div className="flex items-center justify-between">
                  <span>Permissões de escrita:</span>
                  <span className="text-ok">Mediadas pelo Host Rust</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Audit Trail:</span>
                  <span>Ativo (SQLite WAL)</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTool === 'editor' && (
          <EditorPane
            project={project}
            filePath={activeFile}
            openFiles={openFiles}
            onSelectFile={handleSelectFile}
            onCloseFile={handleCloseFile}
            diffOriginal={diffOriginal}
            onExitDiff={() => setDiffOriginal(null)}
          />
        )}

        {activeTool === 'explorer' && (
          <FileExplorer
            project={project}
            onOpenFile={handleSelectFile}
          />
        )}

        {activeTool === 'terminal' && (
          <TerminalPane project={project} />
        )}

        {activeTool === 'git' && (
          <GitPanel
            project={project}
            onOpenDiff={(path: string, original: string) => {
              setDiffOriginal(original);
              if (!openFiles.includes(path)) setOpenFiles((prev) => [...prev, path]);
              setActiveFile(path);
              onToolChange('editor');
            }}
          />
        )}

        {activeTool === 'agents' && (
          <AgentsPanel project={project} />
        )}

        {activeTool === 'browser' && (
          <BrowserPane project={project} />
        )}

        {activeTool === 'notes' && (
          <NotesPane project={project} />
        )}

        {activeTool === 'tasks' && (
          <TasksPane project={project} />
        )}
      </div>
    </aside>
  );
}
