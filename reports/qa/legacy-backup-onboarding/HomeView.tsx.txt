import {
  ArrowRight,
  Clock,
  FolderKanban,
  LayoutTemplate,
  Plus,
} from 'lucide-react';
import type { Project, Workspace } from '@cactos-ide/shared-types';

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
  onOpenClone?: () => void;
  onApplyTemplate: (preset: TemplatePreset) => void;
};

const TEMPLATES: Array<{ id: TemplatePreset; name: string; description: string }> = [
  { id: 'empty', name: 'Workspace vazio', description: 'Comece com uma tela limpa.' },
  { id: 'fullstack', name: 'Full Stack', description: 'Código, terminal e navegador.' },
  { id: 'review', name: 'Code Review', description: 'Compare mudanças com agentes.' },
  { id: 'bugfix', name: 'Correção de bugs', description: 'Isole problemas e tarefas.' },
  { id: 'tests', name: 'Testes automatizados', description: 'Organize cenários e validações.' },
  { id: 'deploy', name: 'Entrega', description: 'Organize uma etapa de entrega.' },
  { id: 'multiagent', name: 'Equipe multiagente', description: 'Divida o trabalho entre agentes.' },
  { id: 'workspace_complete', name: 'Mesa completa', description: 'Agentes, navegador e tarefas.' },
];

export function HomeView({
  projects,
  workspaces,
  activeProject,
  onSelectWorkspace,
  onOpenNewProject,
  onOpenClone,
  onApplyTemplate,
}: HomeViewProps) {
  return (
    <main className="home-view">
      <div className="home-scroll">
        <div className="home-shell">
          <header className="home-header">
            <div className="home-header-copy">
              <span className="home-eyebrow">CACTOS IDE · WORKSPACE LOCAL</span>
              <h1>Onde você quer começar?</h1>
              <p>Abra um projeto existente ou monte uma mesa de trabalho pronta para executar.</p>
            </div>
            <div className="home-header-actions"><button onClick={onOpenClone} className="home-secondary-button"><FolderKanban className="size-3.5" /> Clonar repositório</button><button onClick={onOpenNewProject} className="home-primary-button"><Plus className="size-4" /> Novo projeto</button></div>
          </header>

          <div className="home-overview-grid">
            <section className="home-panel home-projects-panel">
              <div className="home-panel-heading">
                <div><span className="home-section-kicker">SEUS PROJETOS</span><h2>Projetos recentes</h2></div>
                <span className="home-count">{projects.length}</span>
              </div>
              {projects.length === 0 ? (
                <div className="home-empty-state">
                  <FolderKanban className="size-7" />
                  <h3>Nenhum projeto registrado</h3>
                  <p>Crie um novo projeto ou comece por um dos modelos abaixo.</p>
                  <button onClick={onOpenNewProject} className="home-secondary-button"><Plus className="size-3.5" /> Criar primeiro projeto</button>
                </div>
              ) : (
                <div className="home-project-grid">
                  {projects.map((proj) => {
                    const projWorkspaces = workspaces.filter((w) => w.projectId === proj.id);
                    return (
                      <article key={proj.id} className="home-project-card">
                        <div className="home-project-topline"><span className="home-project-icon"><FolderKanban className="size-4" /></span><span className="home-project-name">{proj.name}</span><span className="home-local-badge">{proj.path.startsWith('ssh://') ? 'SSH' : 'LOCAL'}</span></div>
                        <p className="home-project-path">{proj.path}</p>
                        <div className="home-project-meta"><span><LayoutTemplate className="size-3" /> {projWorkspaces.length} workspace{projWorkspaces.length === 1 ? '' : 's'}</span><span><Clock className="size-3" /> estado local</span></div>
                        <div className="home-workspace-list">
                          {projWorkspaces.slice(0, 3).map((workspace) => (
                            <button key={workspace.id} onClick={() => onSelectWorkspace(workspace, proj)} className="home-workspace-button"><span className="home-status-dot" /><span>{workspace.name}</span><ArrowRight className="size-3.5" /></button>
                          ))}
                          {projWorkspaces.length === 0 && <span className="home-project-path">Nenhum workspace criado.</span>}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="home-panel home-activity-panel">
              <div className="home-panel-heading"><div><span className="home-section-kicker">TIMELINE</span><h2>Atividade recente</h2></div><Clock className="home-heading-icon size-4" /></div>
              <div className="home-activity-list"><div className="home-empty-state"><Clock className="size-6" /><p>A atividade aparecerá aqui após sessões reais de agentes ou operações do workspace.</p></div></div>
            </section>
          </div>

          <section className="home-panel home-templates-panel">
            <div className="home-panel-heading home-templates-heading"><div><span className="home-section-kicker">COMECE MAIS RÁPIDO</span><h2>Modelos de workspace</h2><p>Escolha uma estrutura pronta para {activeProject ? activeProject.name : 'o seu próximo projeto'}.</p></div><LayoutTemplate className="home-heading-icon size-5" /></div>
            <div className="home-template-grid">
              {TEMPLATES.map((tpl) => <button key={tpl.id} onClick={() => onApplyTemplate(tpl.id)} className="home-template-card"><span className="home-template-mark"><LayoutTemplate className="size-3.5" /></span><span><strong>{tpl.name}</strong><small>{tpl.description}</small></span><ArrowRight className="home-template-arrow size-3.5" /></button>)}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
