import { useEffect, useState } from 'react';
import { FolderGit2, FolderOpen, Globe, Loader2, Plus, Server, Settings, SlidersHorizontal, ListChecks } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { AccountBadge } from '../../components/layout/AccountBadge';
import { OwnerAvatar } from '../../components/projects/OwnerAvatar';
import { gitBranches, gitRemoteUrl, isTauriRuntime } from '../../lib/runtime';
import { parseGitHubRemote } from '../../lib/git-remote';
import { readGitSetup } from '../setup-service';

export type HomeAction = 'open' | 'clone' | 'create' | 'ssh';

type Props = {
  projects: Project[];
  pendingSetup: string[];
  error: string | null;
  busy: HomeAction | null;
  onAction: (action: HomeAction) => void;
  onOpenProject: (project: Project) => void;
  onOpenSettings: () => void;
  onContinueSetup: () => void;
  onPersonalize: () => void;
  onDismissError: () => void;
};

const ACTIONS: Array<{ id: HomeAction; icon: typeof FolderOpen; title: string; text: string }> = [
  { id: 'open', icon: FolderOpen, title: 'Abrir pasta', text: 'Escolha uma pasta ou repositório existente.' },
  { id: 'clone', icon: Globe, title: 'Clonar repositório', text: 'Traga um repositório Git por URL.' },
  { id: 'create', icon: Plus, title: 'Criar projeto', text: 'Comece numa pasta nova.' },
  { id: 'ssh', icon: Server, title: 'Conectar a um host SSH', text: 'Abra uma pasta em um servidor remoto.' },
];

/** Home sem projeto aberto: sem sidebars nem painéis. Nada é criado, clonado ou conectado sem uma ação explícita. */
export function EmptyWorkspaceHome({ projects, pendingSetup, error, busy, onAction, onOpenProject, onOpenSettings, onContinueSetup, onPersonalize, onDismissError }: Props) {
  const [gitMissing, setGitMissing] = useState(false);
  useEffect(() => {
    if (!isTauriRuntime) return;
    readGitSetup().then((status) => setGitMissing(!status.gitInstalled)).catch(() => undefined);
  }, []);

  return (
    <div className="eh-shell" data-tauri-drag-region>
      <header className="eh-top" data-tauri-drag-region>
        <span className="eh-brand"><img src="/brand/cactos-mark-green.png" alt="" /> Cactos IDE</span>
        <span className="fr-spacer" data-tauri-drag-region />
        <span style={{ marginLeft: 'auto' }}><AccountBadge /></span>
        <button type="button" className="fr-btn fr-btn--ghost" onClick={onOpenSettings} aria-label="Abrir configurações"><Settings size={14} aria-hidden /> Configurações</button>
      </header>
      <main className="eh-main">
        <div className="eh-content">
          <div className="eh-hello">
            <h1>Bem-vindo ao Cactos IDE</h1>
            <p>Abra um projeto para começar. Nada é criado ou conectado até você escolher.</p>
          </div>

          {error && <div role="alert" className="eh-error">{error} <button type="button" className="fr-link" onClick={onDismissError}>Dispensar</button></div>}
          {gitMissing && <div role="status" className="eh-error">O Git não foi encontrado neste computador. Abrir pastas funciona, mas clonar e as ferramentas Git precisam dele.</div>}

          <div className="eh-actions" role="group" aria-label="Começar">
            {ACTIONS.map(({ id, icon: Icon, title, text }) => (
              <button key={id} type="button" className="eh-action" disabled={busy !== null || (id === 'clone' && gitMissing)} onClick={() => onAction(id)}>
                {busy === id ? <Loader2 size={20} className="fr-spin" aria-hidden /> : <Icon size={20} aria-hidden />}
                <strong>{title}</strong><span>{text}</span>
              </button>
            ))}
          </div>

          {(pendingSetup.length > 0) && (
            <div className="eh-notice" role="status">
              <ListChecks size={16} aria-hidden />
              <span>Configuração pendente ({pendingSetup.length}): {pendingSetup.join(', ')}.</span>
              <span className="fr-spacer" />
              <button type="button" className="fr-btn" onClick={onContinueSetup}>Continuar configuração</button>
            </div>
          )}

          <section className="eh-section" aria-labelledby="eh-recents">
            <h2 id="eh-recents">Projetos recentes</h2>
            {projects.length === 0 ? (
              <div className="eh-empty"><FolderGit2 size={22} aria-hidden /><p>Você ainda não abriu nenhum projeto. Use uma das ações acima.</p></div>
            ) : (
              <ul className="eh-recents">
                {projects.map((project) => <RecentProject key={project.id} project={project} onOpen={() => onOpenProject(project)} />)}
              </ul>
            )}
          </section>

          <div>
            <button type="button" className="fr-btn fr-btn--ghost" onClick={onPersonalize}><SlidersHorizontal size={14} aria-hidden /> Personalizar IDE</button>
          </div>
        </div>
      </main>
    </div>
  );
}

function RecentProject({ project, onOpen }: { project: Project; onOpen: () => void }) {
  const remote = project.path.startsWith('ssh://');
  const [branch, setBranch] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => {
    if (remote || !isTauriRuntime) return;
    let cancelled = false;
    gitBranches(project.path).then((items) => !cancelled && setBranch(items.find((item) => item.current)?.name ?? null)).catch(() => undefined);
    gitRemoteUrl(project.path).then((url) => !cancelled && setOwner(parseGitHubRemote(url)?.owner ?? null)).catch(() => undefined);
    return () => { cancelled = true; };
  }, [project.path, remote]);
  return (
    <li>
      <button type="button" className="eh-recent" onClick={onOpen} aria-label={`Reabrir ${project.name}`}>
        <OwnerAvatar owner={owner} fallbackLabel={project.name} size={22} />
        <span className="eh-recent-name">{project.name}</span>
        <span className="eh-recent-path">{remote ? `SSH · ${project.path.replace(/^ssh:\/\//, '')}` : project.path}</span>
        {branch && <span className="fr-badge" data-tone="muted">{branch}</span>}
      </button>
    </li>
  );
}
