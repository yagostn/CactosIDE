import { useState } from 'react';
import {
  ArrowRight,
  Bot,
  Clock,
  FolderKanban,
  LayoutTemplate,
  Plus,
} from 'lucide-react';
import type { Project, Workspace } from '@workflow-ide/shared-types';

export type TemplatePreset =
  | 'empty'
  | 'fullstack'
  | 'review'
  | 'bugfix'
  | 'tests'
  | 'deploy'
  | 'multiagent'
  | 'workspace_complete';

type HomeViewProps = {
  projects: Project[];
  workspaces: Workspace[];
  activeProject: Project | null;
  onSelectWorkspace: (workspace: Workspace, project: Project) => void;
  onOpenNewProject: () => void;
  onApplyTemplate: (preset: TemplatePreset) => void;
};

const TEMPLATES: Array<{ id: TemplatePreset; name: string }> = [
  { id: 'empty', name: 'Workspace vazio' },
  { id: 'fullstack', name: 'Desenvolvimento Full Stack' },
  { id: 'review', name: 'Code Review' },
  { id: 'bugfix', name: 'Correção de Bugs' },
  { id: 'tests', name: 'Testes Automatizados' },
  { id: 'deploy', name: 'Deploy Simulado' },
  { id: 'multiagent', name: 'Equipe Multiagente' },
  { id: 'workspace_complete', name: 'Mesa de trabalho (agentes + navegador + tarefas)' },
];

const INITIAL_ACTIVITIES = [
  {
    sender: 'Claude Arquiteto',
    recipient: 'Codex Backend',
    message: 'Solicitei correção ao Codex.',
    workspace: 'Desenvolvimento de API',
    time: 'há 10 min',
    statusDot: 'bg-faint',
  },
  {
    sender: 'Gemini QA',
    recipient: 'Codex Backend',
    message: 'Identifiquei um teste falhando na renovação de sessão.',
    workspace: 'Desenvolvimento de API',
    time: 'há 11 min',
    statusDot: 'bg-err',
  },
  {
    sender: 'Codex Backend',
    recipient: 'Claude Arquiteto',
    message: 'Endpoints implementados. Solicitando revisão.',
    workspace: 'Desenvolvimento de API',
    time: 'há 13 min',
    statusDot: 'bg-faint',
  },
  {
    sender: 'Claude Arquiteto',
    recipient: 'Todos',
    message: 'Dividi o módulo de autenticação em três tarefas.',
    workspace: 'Desenvolvimento de API',
    time: 'há 14 min',
    statusDot: 'bg-faint',
  },
];

export function HomeView({
  projects,
  workspaces,
  activeProject,
  onSelectWorkspace,
  onOpenNewProject,
  onApplyTemplate,
}: HomeViewProps) {
  const [activities] = useState(INITIAL_ACTIVITIES);

  return (
    <main className="relative min-w-0 flex-1 overflow-hidden">
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-5xl px-6 py-10">
          {/* Header */}
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="ide-label mb-1">Workflow IDE</div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                Seus projetos
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Escolha um workspace para abrir a mesa de trabalho com os agentes.
              </p>
            </div>
            <button
              onClick={onOpenNewProject}
              className="flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground shadow-sm transition-all hover:bg-primary/90 active:scale-95"
            >
              <Plus className="size-3.5" />
              Novo projeto
            </button>
          </div>

          {/* Projetos Grid */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {projects.length === 0 ? (
              <div className="col-span-full flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-card/40 p-8 text-center">
                <FolderKanban className="size-8 text-muted-foreground/50" />
                <h3 className="mt-3 text-sm font-medium text-foreground">Nenhum projeto registrado</h3>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  Crie um novo projeto ou comece com um dos modelos abaixo para iniciar sua mesa de trabalho.
                </p>
                <button
                  onClick={onOpenNewProject}
                  className="mt-4 flex h-7 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                >
                  <Plus className="size-3" />
                  Criar primeiro projeto
                </button>
              </div>
            ) : (
              projects.map((proj) => {
                const projWorkspaces = workspaces.filter((w) => w.projectId === proj.id);
                return (
                  <div
                    key={proj.id}
                    className="flex flex-col rounded-xl border border-border bg-card p-4 transition-all duration-200 hover:border-faint hover:shadow-lg"
                  >
                    <div className="flex items-center gap-2">
                      <FolderKanban className="size-4 text-muted-foreground" />
                      <span className="flex-1 truncate font-medium text-foreground">{proj.name}</span>
                      <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-faint">Local</span>
                    </div>
                    <p className="mt-1 line-clamp-2 min-h-8 text-[11.5px] text-muted-foreground">
                      {proj.path}
                    </p>
                    <div className="mt-2 flex gap-3 text-[10.5px] text-faint">
                      <span>{projWorkspaces.length || 1} workspaces</span>
                      <span className="flex items-center gap-1">
                        <Bot className="size-3" />
                        4
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="size-3" />
                        ativo
                      </span>
                    </div>

                    <div className="mt-3 space-y-0.5 border-t border-border pt-2">
                      {projWorkspaces.length > 0 ? (
                        projWorkspaces.slice(0, 3).map((w) => (
                          <button
                            key={w.id}
                            onClick={() => onSelectWorkspace(w, proj)}
                            className="flex h-7 w-full items-center gap-2 rounded px-1.5 text-left text-[12px] text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                          >
                            <span className="inline-block size-1.5 shrink-0 rounded-full bg-ok" />
                            <span className="flex-1 truncate">{w.name}</span>
                            <ArrowRight className="size-3 text-faint" />
                          </button>
                        ))
                      ) : (
                        <button
                          onClick={() =>
                            onSelectWorkspace(
                              {
                                id: 'main',
                                projectId: proj.id,
                                name: 'Principal',
                                layout: 'default',
                                createdAt: new Date().toISOString(),
                                updatedAt: new Date().toISOString(),
                              },
                              proj,
                            )
                          }
                          className="flex h-7 w-full items-center gap-2 rounded px-1.5 text-left text-[12px] text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                        >
                          <span className="inline-block size-1.5 shrink-0 rounded-full bg-faint" />
                          <span className="flex-1 truncate">Principal</span>
                          <ArrowRight className="size-3 text-faint" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Modelos e Atividade Recente */}
          <div className="mt-10 grid gap-8 lg:grid-cols-3">
            {/* Modelos */}
            <section className="lg:col-span-2">
              <h2 className="mb-1.5 flex items-center gap-2 text-sm font-medium text-foreground">
                <LayoutTemplate className="size-4 text-muted-foreground" />
                Começar com um modelo
              </h2>
              <p className="mb-3 text-[11.5px] text-faint">
                Cria ou abre uma mesa de trabalho pré-configurada em{' '}
                <span className="text-muted-foreground font-medium">
                  {activeProject ? activeProject.name : 'Workspace ativo'}
                </span>
                .
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    onClick={() => onApplyTemplate(tpl.id)}
                    className="rounded-lg border border-border bg-card px-3 py-2.5 text-left text-[12px] text-muted-foreground transition-all hover:border-faint hover:bg-hover/50 hover:text-foreground active:scale-[0.99]"
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
            </section>

            {/* Atividade recente */}
            <section>
              <h2 className="mb-3 text-sm font-medium text-foreground">Atividade recente</h2>
              <div className="space-y-2.5">
                {activities.map((act, index) => (
                  <div key={index} className="flex gap-2 text-[11.5px]">
                    <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${act.statusDot}`} />
                    <div className="min-w-0">
                      <div className="truncate text-foreground font-medium">
                        {act.sender} → {act.recipient}: {act.message}
                      </div>
                      <div className="truncate text-faint text-[10.5px]">
                        {act.workspace} · {act.time}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
