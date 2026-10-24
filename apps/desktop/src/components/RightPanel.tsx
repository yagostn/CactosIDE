import { useState } from 'react';
import {
  CodeXml,
  FolderTree,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { Project, Workspace } from '@cactos-ide/shared-types';
import { FileExplorer } from './FileExplorer';
import { TerminalPane } from './TerminalPane';
import { GitPanel } from './GitPanel';
import { AgentsPanel } from './AgentsPanel';
import { BrowserPane } from './BrowserPane';
import { NotesPane } from './NotesPane';
import { TasksPane } from './TasksPane';
import { ProcessPanel } from './ProcessPanel';
import { LogsPane } from './LogsPane';

export type RightTool =
  | 'code'
  | 'explorer'
  | 'terminal'
  | 'git'
  | 'agents'
  | 'logs'
  | 'inspector'
  | 'cli'
  | 'processes'
  | 'browser'
  | 'notes'
  | 'tasks';

const RIGHT_TOOL_LABELS: Record<RightTool, string> = {
  code: 'Editor',
  explorer: 'Arquivos',
  terminal: 'Terminal',
  git: 'Git',
  agents: 'Agentes',
  logs: 'Logs',
  inspector: 'Inspector',
  cli: 'Agent CLI',
  processes: 'Processos',
  browser: 'Navegador',
  notes: 'Notas',
  tasks: 'Tarefas',
};

type RightPanelProps = {
  open: boolean;
  onClose: () => void;
  project: Project | null;
  workspace: Workspace | null;
  activeTool: RightTool;
  activeFile: string | null;
  onOpenFile: (filePath: string) => void;
  onOpenDiff: (filePath: string, original: string) => void;
  onFocusEditor: () => void;
};

export function RightPanel({
  open,
  onClose,
  project,
  activeTool,
  activeFile,
  onOpenFile,
  onOpenDiff,
  onFocusEditor,
}: RightPanelProps) {
  const [panelWidth, setPanelWidth] = useState(400);
  const isExpanded = panelWidth > 400;

  if (!open) return null;

  const width = `${panelWidth}px`;

  return (
    <aside
      className="cactos-right-panel chrome-glass relative flex h-full shrink-0 flex-col border-l border-border transition-[width] duration-200"
      style={{ width }}
    >
      <div className="cactos-right-panel-titlebar">
        <div className="cactos-right-panel-heading">
          <FolderTree className="size-3.5" />
          <strong>{project?.name ?? 'Workspace'}</strong>
          <span>{RIGHT_TOOL_LABELS[activeTool]}</span>
        </div>
        <div className="cactos-right-panel-actions">
          <button
            onClick={() => setPanelWidth(isExpanded ? 400 : 640)}
            aria-label={isExpanded ? 'Recolher painel' : 'Expandir painel'}
            title={isExpanded ? 'Largura padrão' : 'Expandir painel'}
          >
            {isExpanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </button>
          <button onClick={onClose} aria-label="Fechar painel" title="Fechar painel">
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {/* 2. PANEL CONTENT */}
      <div className="min-h-0 flex-1 overflow-hidden flex flex-col">
        {activeTool === 'agents' && <div className="h-full overflow-y-auto"><AgentsPanel project={project} /></div>}

        {/* INSPECTOR TAB */}
        {activeTool === 'inspector' && (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-faint">
            <SlidersHorizontal className="size-8 mb-2 opacity-50" />
            <div className="text-xs font-medium text-foreground">Inspector</div>
            <p className="mt-1 text-[11px]">Selecione um nó no canvas para configurar.</p>
          </div>
        )}

        {activeTool === 'processes' && <div className="h-full overflow-y-auto"><ProcessPanel project={project} /></div>}
        {activeTool === 'browser' && <div className="h-full"><BrowserPane project={project} /></div>}
        {activeTool === 'notes' && <div className="h-full overflow-y-auto"><NotesPane project={project} /></div>}
        {activeTool === 'tasks' && <div className="h-full overflow-y-auto"><TasksPane project={project} /></div>}
        {activeTool === 'logs' && <LogsPane project={project} />}

        {/* CODE TAB */}
        {activeTool === 'code' && (
          <div className="cactos-right-editor-link">
            <CodeXml className="cactos-right-editor-link-icon" />
            <strong>Editor central</strong>
            <p>Os arquivos abertos aparecem nas abas da área central.</p>
            {activeFile && <span className="cactos-right-editor-link-file">{activeFile}</span>}
            <button type="button" onClick={onFocusEditor}>Focar editor</button>
          </div>
        )}

        {/* EXPLORER TAB */}
        {activeTool === 'explorer' && (
          <div className="h-full">
            <FileExplorer
              project={project}
              onOpenFile={onOpenFile}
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
              onOpenDiff={onOpenDiff}
            />
          </div>
        )}

        {/* CLI TAB (Real Tauri agent sessions) */}
        {activeTool === 'cli' && (
          <div className="h-full overflow-y-auto">
            <AgentsPanel project={project} />
          </div>
        )}
      </div>

      <div
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none hover:bg-primary/30"
        onPointerDown={(event) => {
          event.preventDefault();
          const resize = (moveEvent: PointerEvent) => setPanelWidth(Math.min(760, Math.max(320, window.innerWidth - moveEvent.clientX)));
          const stop = () => {
            window.removeEventListener('pointermove', resize);
            window.removeEventListener('pointerup', stop);
          };
          window.addEventListener('pointermove', resize);
          window.addEventListener('pointerup', stop, { once: true });
        }}
      />
    </aside>
  );
}
