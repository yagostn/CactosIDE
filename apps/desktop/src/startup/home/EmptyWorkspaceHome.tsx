import { useEffect, useState } from 'react';
import { ArrowUpRight, FolderClock, FolderOpen, GitFork, ListChecks, Loader2, Plus, Server, Settings, SlidersHorizontal } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { AccountBadge } from '../../components/layout/AccountBadge';
import { WorkspaceSwitcher } from '../../components/layout/WorkspaceSwitcher';
import { OwnerAvatar } from '../../components/projects/OwnerAvatar';
import { relativeTime } from '../../lib/chat-history';
import { abbreviatePath, sshLabel } from '../../lib/path-display';
import { gitBranches, gitRemoteUrl, isTauriRuntime } from '../../lib/runtime';
import { parseGitHubRemote } from '../../lib/git-remote';
import { readGitSetup } from '../setup-service';
import { BrandLogo } from '../shared/BrandLogo';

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
  { id: 'open', icon: FolderOpen, title: 'Abrir pasta', text: 'Continue trabalhando em um projeto local.' },
  { id: 'clone', icon: GitFork, title: 'Clonar repositório', text: 'Importe um projeto a partir de uma URL Git.' },
  { id: 'create', icon: Plus, title: 'Criar projeto', text: 'Inicie um novo projeto no seu ambiente.' },
  { id: 'ssh', icon: Server, title: 'Conectar via SSH', text: 'Acesse projetos em um servidor remoto.' },
];

/** Quantos projetos recentes a Home lista (a lista completa continua na barra lateral da IDE). */
export const RECENT_LIMIT = 8;

/**
 * Home sem projeto aberto: sem sidebars nem painéis. Nada é criado, clonado ou conectado sem uma ação explícita.
 * A barra superior usa a logo completa oficial e respeita os controles nativos (macOS reserva o canto esquerdo).
 */
export function EmptyWorkspaceHome({ projects, pendingSetup, error, busy, onAction, onOpenProject, onOpenSettings, onContinueSetup, onPersonalize, onDismissError }: Props) {
  const [gitMissing, setGitMissing] = useState(false);
  useEffect(() => {
    if (!isTauriRuntime) return;
    readGitSetup().then((status) => setGitMissing(!status.gitInstalled)).catch(() => undefined);
  }, []);

  return (
    <div className="eh-shell" data-tauri-drag-region>
      <header className="eh-top" data-tauri-drag-region>
        <span className="eh-brand" data-tauri-drag-region><BrandLogo variant="sm" className="eh-logo" /></span>
        <span className="fr-spacer" data-tauri-drag-region />
        <AccountBadge size={30} />
        <button type="button" className="eh-settings" onClick={onOpenSettings} aria-label="Abrir configurações" title="Configurações"><Settings size={17} aria-hidden /><span>Configurações</span></button>
      </header>
      <main className="eh-main">
        <div className="eh-content">
          <div className="eh-hello">
            <h1>Bem-vindo ao seu espaço de desenvolvimento.</h1>
            <p>Escolha como deseja começar. Seus projetos, ferramentas e agentes estão a poucos cliques de distância.</p>
          </div>

          <div className="eh-workspace" role="group" aria-label="Espaço de trabalho">
            <span className="eh-workspace-label">Espaço de trabalho</span>
            <WorkspaceSwitcher variant="home" />
          </div>

          {error && <div role="alert" className="eh-error">{error} <button type="button" className="fr-link" onClick={onDismissError}>Dispensar</button></div>}
          {gitMissing && <div role="status" className="eh-error">O Git não foi encontrado neste computador. Abrir pastas funciona, mas clonar e as ferramentas Git precisam dele.</div>}

          <div className="eh-actions" role="group" aria-label="Começar">
            {ACTIONS.map(({ id, icon: Icon, title, text }) => (
              <button key={id} type="button" className="eh-action" disabled={busy !== null || (id === 'clone' && gitMissing)} onClick={() => onAction(id)}>
                <span className="eh-action-icon">{busy === id ? <Loader2 size={18} className="fr-spin" aria-hidden /> : <Icon size={18} aria-hidden />}</span>
                <strong>{title}</strong>
                <span className="eh-action-text">{text}</span>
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
              <div className="eh-empty">
                <span className="eh-empty-icon" aria-hidden><FolderClock size={24} /></span>
                <strong>Nenhum projeto recente</strong>
                <p>Os projetos que você abrir aparecerão aqui para acesso rápido.</p>
              </div>
            ) : (
              <ul className="eh-recents">
                {projects.slice(0, RECENT_LIMIT).map((project) => <RecentProject key={project.id} project={project} onOpen={() => onOpenProject(project)} />)}
              </ul>
            )}
          </section>

          <div className="eh-personalize">
            <span>Interface, editor, terminal e preferências.</span>
            <button type="button" className="fr-btn" onClick={onPersonalize}><SlidersHorizontal size={14} aria-hidden /> Personalizar IDE</button>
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
  const opened = project.updatedAt && !Number.isNaN(Date.parse(project.updatedAt)) ? relativeTime(project.updatedAt) : null;
  return (
    <li>
      <button type="button" className="eh-recent" onClick={onOpen} aria-label={`Reabrir ${project.name}`}>
        <OwnerAvatar owner={owner} fallbackLabel={project.name} size={30} />
        <span className="eh-recent-main">
          <span className="eh-recent-name">{project.name}</span>
          <span className="eh-recent-path" title={remote ? project.path : project.path}>{remote ? `SSH · ${sshLabel(project.path)}` : abbreviatePath(project.path)}</span>
        </span>
        <span className="eh-recent-meta">
          <span className="fr-badge" data-tone={remote ? 'warn' : 'muted'}>{remote ? 'Remoto' : 'Local'}</span>
          {branch && <span className="fr-badge" data-tone="muted">{branch}</span>}
          {opened && <time className="eh-recent-when" dateTime={project.updatedAt}>{opened}</time>}
        </span>
        <ArrowUpRight size={15} className="eh-recent-go" aria-hidden />
      </button>
    </li>
  );
}
