import { useState } from 'react';
import {
  ChevronDown,
  CircleHelp,
  Cloud,
  FolderKanban,
  House,
  Monitor,
  Plus,
  Search,
  Server,
  Settings,
  Workflow,
} from 'lucide-react';
import type { Project, Workspace } from '@workflow-ide/shared-types';

type SidebarProps = {
  collapsed: boolean;
  onToggle: () => void;
  viewMode: 'home' | 'canvas' | 'console' | 'chat';
  onGoHome: () => void;
  projects: Project[];
  activeProject: Project | null;
  onProjectSelect: (project: Project) => void;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  onWorkspaceSelect: (workspace: Workspace) => void;
  onCreateWorkspace: () => void;
  onOpenNewProject: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings?: () => void;
  runningAgentsCount?: number;
};

export function Sidebar({
  collapsed,
  viewMode,
  onGoHome,
  projects,
  activeProject,
  onProjectSelect,
  workspaces,
  activeWorkspace,
  onWorkspaceSelect,
  onCreateWorkspace,
  onOpenNewProject,
  onOpenCommandPalette,
  onOpenSettings,
}: SidebarProps) {
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const [workspacesExpanded, setWorkspacesExpanded] = useState(true);
  const [agentsExpanded, setAgentsExpanded] = useState(true);
  const [environmentsExpanded, setEnvironmentsExpanded] = useState(true);

  if (collapsed) {
    return (
      <aside
        className="chrome-glass relative flex h-full shrink-0 flex-col items-center border-r border-border py-2"
        style={{ width: '56px' }}
      >
        <button
          onClick={onGoHome}
          className={`flex size-9 items-center justify-center rounded-lg transition-colors cursor-pointer ${
            viewMode === 'home'
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:bg-hover hover:text-foreground'
          }`}
          title="Início"
        >
          <House className="size-4" />
        </button>

        <div className="my-2 h-px w-6 bg-border" />

        <button
          onClick={onOpenCommandPalette}
          className="flex size-9 items-center justify-center rounded-lg text-faint hover:bg-hover hover:text-foreground cursor-pointer"
          title="Buscar (Ctrl+K)"
        >
          <Search className="size-4" />
        </button>

        <button
          onClick={onOpenNewProject}
          className="flex size-9 items-center justify-center rounded-lg text-faint hover:bg-hover hover:text-foreground cursor-pointer"
          title="Novo Projeto"
        >
          <Plus className="size-4" />
        </button>

        <div className="mt-auto flex flex-col items-center gap-2">
          <div className="flex size-7 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary/60 text-[10px] font-semibold text-primary-foreground">
            YS
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside
      className="chrome-glass relative flex h-full shrink-0 flex-col border-r border-border select-none"
      style={{ width: '244px' }}
    >
      <div className="flex-1 overflow-y-auto">
        {/* Search bar & Home */}
        <div className="space-y-px px-2 pt-2">
          <button
            onClick={onOpenCommandPalette}
            className="mb-2 flex h-8 w-full items-center gap-2 rounded-lg border border-border bg-background/70 px-2.5 text-[12px] text-faint shadow-sm transition-all hover:border-primary/40 hover:text-muted-foreground hover:shadow-md cursor-pointer"
          >
            <Search className="size-3.5" />
            <span className="flex-1 text-left">Buscar ou executar…</span>
            <kbd className="rounded border border-border px-1 font-mono text-[9.5px]">Ctrl K</kbd>
          </button>

          <button
            onClick={onGoHome}
            className={`group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 ${
              viewMode === 'home'
                ? 'nav-active text-foreground font-medium'
                : 'text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground'
            }`}
          >
            <House className="size-3.5" />
            Início
          </button>
        </div>

        {/* PROJETOS */}
        <div className="px-2 py-1.5">
          <div className="group/sec mb-0.5 flex h-6 items-center gap-1 px-1">
            <button
              onClick={() => setProjectsExpanded(!projectsExpanded)}
              className="flex flex-1 items-center gap-1 text-left cursor-pointer"
              aria-expanded={projectsExpanded}
            >
              <ChevronDown
                className={`size-3 text-faint transition-transform duration-150 ${projectsExpanded ? '' : '-rotate-90'}`}
              />
              <span className="ide-label">Projetos</span>
              <span className="ml-1 rounded bg-hover px-1 font-mono text-[9.5px] text-faint">
                {projects.length}
              </span>
            </button>
            <button
              onClick={onOpenNewProject}
              aria-label="Adicionar em Projetos"
              className="rounded p-0.5 text-faint opacity-0 transition-opacity hover:bg-hover hover:text-foreground group-hover/sec:opacity-100 cursor-pointer"
              title="Novo projeto"
            >
              <Plus className="size-3.5" />
            </button>
          </div>

          {projectsExpanded && (
            <div className="space-y-px">
              {projects.map((proj) => {
                const isSelected = proj.id === activeProject?.id;
                return (
                  <button
                    key={proj.id}
                    onClick={() => onProjectSelect(proj)}
                    className={`group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 ${
                      isSelected
                        ? 'nav-active text-foreground font-medium [&>svg:first-child]:text-primary'
                        : 'text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground'
                    }`}
                  >
                    <FolderKanban className="size-3.5 shrink-0" />
                    <span className="flex-1 truncate">{proj.name}</span>
                  </button>
                );
              })}
              {projects.length === 0 && (
                <div className="px-2 py-1 text-[11px] text-faint">Nenhum projeto registrado</div>
              )}
            </div>
          )}
        </div>

        {/* WORKSPACES */}
        <div className="px-2 py-1.5">
          <div className="group/sec mb-0.5 flex h-6 items-center gap-1 px-1">
            <button
              onClick={() => setWorkspacesExpanded(!workspacesExpanded)}
              className="flex flex-1 items-center gap-1 text-left cursor-pointer"
              aria-expanded={workspacesExpanded}
            >
              <ChevronDown
                className={`size-3 text-faint transition-transform duration-150 ${workspacesExpanded ? '' : '-rotate-90'}`}
              />
              <span className="ide-label">Workspaces</span>
              <span className="ml-1 rounded bg-hover px-1 font-mono text-[9.5px] text-faint">
                {workspaces.length}
              </span>
            </button>
            <button
              onClick={onCreateWorkspace}
              aria-label="Adicionar em Workspaces"
              className="rounded p-0.5 text-faint opacity-0 transition-opacity hover:bg-hover hover:text-foreground group-hover/sec:opacity-100 cursor-pointer"
              title="Novo workspace"
            >
              <Plus className="size-3.5" />
            </button>
          </div>

          {workspacesExpanded && (
            <div className="space-y-px">
              {workspaces.map((ws) => {
                const isSelected = ws.id === activeWorkspace?.id && viewMode === 'canvas';
                return (
                  <button
                    key={ws.id}
                    onClick={() => onWorkspaceSelect(ws)}
                    className={`group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 ${
                      isSelected
                        ? 'nav-active text-foreground font-medium [&>svg:first-child]:text-primary'
                        : 'text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground'
                    }`}
                  >
                    <Workflow className="size-3.5 shrink-0" />
                    <span className="flex-1 truncate">{ws.name}</span>
                    <span className="inline-block size-1.5 shrink-0 rounded-full bg-faint" />
                  </button>
                );
              })}
              {workspaces.length === 0 && (
                <div className="px-2 py-1 text-[11px] text-faint">Nenhum workspace ativo</div>
              )}
            </div>
          )}
        </div>

        {/* AGENTES ATIVOS */}
        <div className="px-2 py-1.5">
          <div className="group/sec mb-0.5 flex h-6 items-center gap-1 px-1">
            <button
              onClick={() => setAgentsExpanded(!agentsExpanded)}
              className="flex flex-1 items-center gap-1 text-left cursor-pointer"
              aria-expanded={agentsExpanded}
            >
              <ChevronDown
                className={`size-3 text-faint transition-transform duration-150 ${agentsExpanded ? '' : '-rotate-90'}`}
              />
              <span className="ide-label">Agentes ativos</span>
              <span className="ml-1 rounded bg-hover px-1 font-mono text-[9.5px] text-faint">
                4
              </span>
            </button>
          </div>

          {agentsExpanded && (
            <div className="space-y-px">
              <div
                role="button"
                className="group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground"
              >
                <img
                  alt="Claude"
                  draggable="false"
                  className="shrink-0 object-contain size-3.5"
                  src="/logos/claude-ai-icon.svg"
                />
                <span className="flex-1 truncate">
                  Claude Code <span className="text-faint">· Arquiteto</span>
                </span>
                <span className="flex items-center gap-1 text-[10px] text-faint">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-warn animate-pulse-dot" />
                  Planejando
                </span>
              </div>

              <div
                role="button"
                className="group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground"
              >
                <span
                  role="img"
                  aria-label="Codex"
                  className="inline-block shrink-0 bg-current size-3.5"
                  style={{
                    maskImage: 'url("/logos/openai_dark.svg")',
                    WebkitMaskImage: 'url("/logos/openai_dark.svg")',
                    maskSize: 'contain',
                    WebkitMaskSize: 'contain',
                    maskRepeat: 'no-repeat',
                    WebkitMaskRepeat: 'no-repeat',
                    maskPosition: 'center',
                    WebkitMaskPosition: 'center',
                  }}
                />
                <span className="flex-1 truncate">
                  Codex <span className="text-faint">· Backend</span>
                </span>
                <span className="flex items-center gap-1 text-[10px] text-faint">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-run animate-pulse-dot" />
                  Executando
                </span>
              </div>

              <div
                role="button"
                className="group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground"
              >
                <span
                  role="img"
                  aria-label="Codex"
                  className="inline-block shrink-0 bg-current size-3.5"
                  style={{
                    maskImage: 'url("/logos/openai_dark.svg")',
                    WebkitMaskImage: 'url("/logos/openai_dark.svg")',
                    maskSize: 'contain',
                    WebkitMaskSize: 'contain',
                    maskRepeat: 'no-repeat',
                    WebkitMaskRepeat: 'no-repeat',
                    maskPosition: 'center',
                    WebkitMaskPosition: 'center',
                  }}
                />
                <span className="flex-1 truncate">
                  Codex <span className="text-faint">· Frontend</span>
                </span>
                <span className="flex items-center gap-1 text-[10px] text-faint">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground" />
                  Aguardando
                </span>
              </div>

              <div
                role="button"
                className="group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground"
              >
                <img
                  alt="Gemini"
                  draggable="false"
                  className="shrink-0 object-contain size-3.5"
                  src="/logos/gemini.svg"
                />
                <span className="flex-1 truncate">
                  Gemini CLI <span className="text-faint">· QA</span>
                </span>
                <span className="flex items-center gap-1 text-[10px] text-faint">
                  <span className="inline-block size-1.5 shrink-0 rounded-full bg-err" />
                  Erro
                </span>
              </div>
            </div>
          )}
        </div>

        {/* AMBIENTES */}
        <div className="px-2 py-1.5">
          <div className="group/sec mb-0.5 flex h-6 items-center gap-1 px-1">
            <button
              onClick={() => setEnvironmentsExpanded(!environmentsExpanded)}
              className="flex flex-1 items-center gap-1 text-left cursor-pointer"
              aria-expanded={environmentsExpanded}
            >
              <ChevronDown
                className={`size-3 text-faint transition-transform duration-150 ${environmentsExpanded ? '' : '-rotate-90'}`}
              />
              <span className="ide-label">Ambientes</span>
            </button>
          </div>

          {environmentsExpanded && (
            <div className="space-y-px">
              <div
                role="button"
                className="group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground"
              >
                <Monitor className="size-3.5 shrink-0" />
                <span className="flex-1 truncate">Local</span>
                <span className="inline-block size-1.5 shrink-0 rounded-full bg-ok" />
              </div>
              <div
                role="button"
                className="group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground"
              >
                <Cloud className="size-3.5 shrink-0" />
                <span className="flex-1 truncate">VPS Ubuntu</span>
                <span className="inline-block size-1.5 shrink-0 rounded-full bg-muted-foreground" />
              </div>
              <div
                role="button"
                className="group relative flex h-7 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-all duration-150 text-muted-foreground hover:translate-x-0.5 hover:bg-hover/70 hover:text-foreground"
              >
                <Server className="size-3.5 shrink-0" />
                <span className="flex-1 truncate">Servidor de desenvolvimento</span>
                <span className="inline-block size-1.5 shrink-0 rounded-full bg-ok" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* User Card at bottom */}
      <div className="m-2 flex items-center gap-1 rounded-xl border border-border bg-background/50 px-2 py-1.5 shadow-sm">
        <div className="relative flex size-7 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary/60 text-[10px] font-semibold text-primary-foreground ring-2 ring-primary/20">
          YS
          <span className="absolute -bottom-0.5 -right-0.5 size-2 rounded-full border-2 border-sidebar bg-ok" />
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[11.5px] text-foreground">Yago Santana</div>
          <div className="font-mono text-[9.5px] text-faint">v0.1.0-proto</div>
        </div>
        <button
          aria-label="Ajuda"
          title="Ajuda"
          className="rounded p-1.5 text-faint hover:bg-hover hover:text-foreground cursor-pointer"
        >
          <CircleHelp className="size-3.5" />
        </button>
        <button
          onClick={onOpenSettings}
          aria-label="Configurações"
          title="Configurações"
          className="rounded p-1.5 text-faint hover:bg-hover hover:text-foreground cursor-pointer"
        >
          <Settings className="size-3.5" />
        </button>
      </div>

      <div className="absolute inset-y-0 -right-0.5 w-1 cursor-col-resize hover:bg-faint/50" />
    </aside>
  );
}
