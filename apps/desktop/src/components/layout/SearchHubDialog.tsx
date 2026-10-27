import { useEffect, useMemo, useState } from 'react';
import { Filter, GitBranch, Search, Settings2, SquareTerminal } from 'lucide-react';
import type { AgentSessionRecord, GitWorktree, Project } from '@cactos-ide/shared-types';
import type { LucideIcon } from 'lucide-react';
import { agentDisplayName, basename, samePath } from '../../lib/agent-meta';
import { relativeTime, sessionTitle } from '../../lib/chat-history';
import { gitWorktrees, listAgentSessions } from '../../lib/runtime';
import type { SettingsCategory, SettingsCategoryId } from '../settings/catalog';
import { Modal } from '../shared/Modal';
import { CanvasIcon } from '../shared/CanvasIcon';
import { ProviderIcon } from '../../startup/shared/ProviderIcon';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';

type SearchAction = { id: string; label: string; icon: LucideIcon | typeof CanvasIcon; run: () => void };
type SearchSession = { project: Project; session: AgentSessionRecord };
type SearchWorktree = { project: Project; worktree: GitWorktree };
type SearchFilter = 'all' | 'chats' | 'terminals' | 'worktrees' | 'actions';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: Project[];
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  actions: SearchAction[];
  settings: SettingsCategory[];
  onSelectChat: (project: Project, sessionId: string) => void;
  onSelectTerminal: (tab: WorkspaceTab) => void;
  onSelectProject: (project: Project) => void;
  onSelectWorktree: (project: Project, worktree: GitWorktree) => void;
  onOpenSettings: (category: SettingsCategoryId) => void;
};

const FILTERS: Array<{ id: SearchFilter; label: string }> = [
  { id: 'all', label: 'Tudo' },
  { id: 'chats', label: 'Chats' },
  { id: 'terminals', label: 'Terminais' },
  { id: 'worktrees', label: 'Worktrees' },
  { id: 'actions', label: 'Configurações e ações' },
];
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
const matches = (query: string, ...values: string[]) => !query || normalize(values.join(' ')).includes(normalize(query.trim()));

export function SearchHubDialog({ open, onOpenChange, projects, tabs, activeTabId, actions, settings, onSelectChat, onSelectTerminal, onSelectProject, onSelectWorktree, onOpenSettings }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilter>('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [sessions, setSessions] = useState<SearchSession[]>([]);
  const [worktrees, setWorktrees] = useState<SearchWorktree[]>([]);
  const [loading, setLoading] = useState(false);
  const term = query.trim();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const localProjects = projects.filter((project) => !project.path.startsWith('ssh://'));
    setLoading(true);
    void Promise.all(localProjects.map(async (project) => {
      const [projectSessions, projectWorktrees] = await Promise.all([
        listAgentSessions(project.path).catch(() => []),
        gitWorktrees(project.path).catch(() => []),
      ]);
      return { project, sessions: projectSessions, worktrees: projectWorktrees };
    })).then((results) => {
      if (cancelled) return;
      setSessions(results.flatMap(({ project, sessions: items }) => items.map((session) => ({ project, session }))).sort((a, b) => Date.parse(b.session.startedAt) - Date.parse(a.session.startedAt)));
      setWorktrees(results.flatMap(({ project, worktrees: items }) => items.filter((worktree) => !worktree.bare).map((worktree) => ({ project, worktree }))));
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [open, projects]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setFilter('all');
      setFilterOpen(false);
    }
  }, [open]);

  const chatResults = useMemo(() => sessions.filter(({ project, session }) => matches(term, sessionTitle(session), agentDisplayName(session.agentId), project.name, session.cwd)), [sessions, term]);
  const terminalResults = useMemo(() => tabs.filter((tab) => tab.kind === 'terminal').slice().reverse().filter((tab) => {
    const project = projects.find((item) => item.id === tab.projectId);
    return matches(term, tab.title, tab.cwd ?? '', project?.name ?? '', tab.sshConnectionId ?? '');
  }), [tabs, projects, term]);
  const worktreeResults = useMemo(() => worktrees.filter(({ project, worktree }) => matches(term, project.name, worktree.branch ?? '', worktree.path, basename(worktree.path))), [worktrees, term]);
  const settingResults = useMemo(() => settings.filter((item) => matches(term, item.label, item.title, item.description)), [settings, term]);
  const actionResults = useMemo(() => actions.filter((item) => matches(term, item.label)), [actions, term]);
  const allowed = (section: Exclude<SearchFilter, 'all' | 'actions'> | 'actions') => filter === 'all' || (section === 'actions' ? filter === 'actions' : filter === section);
  const hasResults = (allowed('chats') && chatResults.length > 0) || (allowed('terminals') && terminalResults.length > 0) || (allowed('worktrees') && worktreeResults.length > 0) || (allowed('actions') && (settingResults.length > 0 || actionResults.length > 0));

  const choose = (callback: () => void) => {
    onOpenChange(false);
    callback();
  };

  const openFirstResult = () => {
    const chat = allowed('chats') ? chatResults[0] : undefined;
    if (chat) return choose(() => onSelectChat(chat.project, chat.session.id));
    const terminal = allowed('terminals') ? terminalResults[0] : undefined;
    if (terminal) return choose(() => onSelectTerminal(terminal));
    const worktree = allowed('worktrees') ? worktreeResults[0] : undefined;
    if (worktree) return choose(() => samePath(worktree.project.path, worktree.worktree.path)
      ? onSelectProject(worktree.project)
      : onSelectWorktree(worktree.project, worktree.worktree));
    const setting = allowed('actions') ? settingResults[0] : undefined;
    if (setting) return choose(() => onOpenSettings(setting.id));
    const action = allowed('actions') ? actionResults[0] : undefined;
    if (action) choose(action.run);
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Buscar" width={1000} className="cx-search-hub-modal">
      <div className="cx-search-hub-top">
        <label className="cx-search-input cx-search-hub-input">
          <Search size={17} aria-hidden />
          <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); openFirstResult(); } }} placeholder="Buscar chats, terminais, worktrees, configurações e ações…" aria-label="Buscar chats, terminais, worktrees, configurações e ações" />
        </label>
        <div className="cx-search-hub-filter-wrap">
          <button type="button" className="cx-button cx-search-hub-filter" aria-expanded={filterOpen} onClick={() => setFilterOpen((value) => !value)}><Filter size={14} aria-hidden /> Filtro</button>
          {filterOpen && <div className="cx-search-hub-filter-menu" role="group" aria-label="Filtrar tipo de resultado">
            {FILTERS.map((item) => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => { setFilter(item.id); setFilterOpen(false); }}>{item.label}</button>)}
          </div>}
        </div>
      </div>

      <div className="cx-search-hub-results" aria-live="polite">
        {!term && (
          <>
            {allowed('chats') && <section className="cx-search-hub-section"><h2>Chats recentes</h2>
              {chatResults.slice(0, 5).map(({ project, session }) => <button key={`${project.id}:${session.id}`} type="button" className="cx-search-hub-row" onClick={() => choose(() => onSelectChat(project, session.id))}>
                <ProviderIcon kind="agent" id={session.agentId} size={22} /><span className="cx-search-hub-copy"><strong>{sessionTitle(session)}</strong><small>{agentDisplayName(session.agentId)} · {project.name}</small></span><span className="cx-search-hub-meta">{relativeTime(session.startedAt)}</span>
              </button>)}
              {chatResults.length === 0 && <p className="cx-search-hub-empty">{loading ? 'Carregando conversas…' : 'Nenhuma conversa recente.'}</p>}
            </section>}
            {allowed('terminals') && <section className="cx-search-hub-section"><h2>Terminais recentes</h2>
              {terminalResults.slice(0, 5).map((tab) => <button key={tab.id} type="button" className="cx-search-hub-row" data-current={tab.id === activeTabId || undefined} onClick={() => choose(() => onSelectTerminal(tab))}>
                <SquareTerminal size={18} aria-hidden /><span className="cx-search-hub-copy"><strong>{tab.cwd ? `${tab.title} · ${basename(tab.cwd)}` : tab.title}</strong><small>{projects.find((project) => project.id === tab.projectId)?.name ?? (tab.sshConnectionId ? 'Sessão SSH' : 'Terminal')}</small></span>{tab.id === activeTabId && <span className="cx-search-hub-badge">Aba atual</span>}
              </button>)}
              {terminalResults.length === 0 && <p className="cx-search-hub-empty">Nenhuma aba de terminal aberta.</p>}
            </section>}
            {allowed('worktrees') && <section className="cx-search-hub-section"><h2>Worktrees dos projetos</h2>
              {worktreeResults.slice(0, 8).map(({ project, worktree }) => <button key={`${project.id}:${worktree.path}`} type="button" className="cx-search-hub-row" onClick={() => choose(() => samePath(project.path, worktree.path) ? onSelectProject(project) : onSelectWorktree(project, worktree))}>
                <GitBranch size={17} aria-hidden /><span className="cx-search-hub-copy"><strong>{worktree.branch?.replace(/^refs\/heads\//, '') ?? basename(worktree.path)}</strong><small>{project.name} · {worktree.path}</small></span>{samePath(project.path, worktree.path) && <span className="cx-search-hub-badge">Principal</span>}
              </button>)}
              {worktreeResults.length === 0 && <p className="cx-search-hub-empty">{loading ? 'Carregando worktrees…' : 'Nenhum worktree encontrado.'}</p>}
            </section>}
            {allowed('actions') && <SearchActions settings={settingResults} actions={actionResults} choose={choose} onOpenSettings={onOpenSettings} />}
          </>
        )}
        {term && (
          <>
            {allowed('chats') && chatResults.length > 0 && <section className="cx-search-hub-section"><h2>Chats</h2>{chatResults.map(({ project, session }) => <button key={`${project.id}:${session.id}`} type="button" className="cx-search-hub-row" onClick={() => choose(() => onSelectChat(project, session.id))}><ProviderIcon kind="agent" id={session.agentId} size={22} /><span className="cx-search-hub-copy"><strong>{sessionTitle(session)}</strong><small>{agentDisplayName(session.agentId)} · {project.name} · {session.cwd}</small></span><span className="cx-search-hub-meta">{relativeTime(session.startedAt)}</span></button>)}</section>}
            {allowed('terminals') && terminalResults.length > 0 && <section className="cx-search-hub-section"><h2>Terminais</h2>{terminalResults.map((tab) => <button key={tab.id} type="button" className="cx-search-hub-row" onClick={() => choose(() => onSelectTerminal(tab))}><SquareTerminal size={18} aria-hidden /><span className="cx-search-hub-copy"><strong>{tab.title}</strong><small>{projects.find((project) => project.id === tab.projectId)?.name ?? 'Terminal'} · {tab.cwd ?? ''}</small></span></button>)}</section>}
            {allowed('worktrees') && worktreeResults.length > 0 && <section className="cx-search-hub-section"><h2>Worktrees</h2>{worktreeResults.map(({ project, worktree }) => <button key={`${project.id}:${worktree.path}`} type="button" className="cx-search-hub-row" onClick={() => choose(() => samePath(project.path, worktree.path) ? onSelectProject(project) : onSelectWorktree(project, worktree))}><GitBranch size={17} aria-hidden /><span className="cx-search-hub-copy"><strong>{worktree.branch?.replace(/^refs\/heads\//, '') ?? basename(worktree.path)}</strong><small>{project.name} · {worktree.path}</small></span></button>)}</section>}
            {allowed('actions') && <SearchActions settings={settingResults} actions={actionResults} choose={choose} onOpenSettings={onOpenSettings} />}
            {!hasResults && <p className="cx-search-hub-empty cx-search-hub-no-results">{loading ? 'Buscando…' : 'Nenhum resultado encontrado.'}</p>}
          </>
        )}
      </div>
      <footer className="cx-search-hub-footer"><span><kbd>Enter</kbd> Abrir</span><span><kbd>Esc</kbd> Fechar</span><span><kbd>Tab</kbd> Filtro</span></footer>
    </Modal>
  );
}

function SearchActions({ settings, actions, choose, onOpenSettings }: { settings: SettingsCategory[]; actions: SearchAction[]; choose: (callback: () => void) => void; onOpenSettings: (category: SettingsCategoryId) => void }) {
  if (!settings.length && !actions.length) return null;
  return <section className="cx-search-hub-section"><h2>Configurações e ações</h2>
    {settings.map(({ id, label, title, icon: Icon }) => <button key={`setting:${id}`} type="button" className="cx-search-hub-row" onClick={() => choose(() => onOpenSettings(id))}><Icon size={17} aria-hidden /><span className="cx-search-hub-copy"><strong>{title}</strong><small>Configurações · {label}</small></span><Settings2 size={14} aria-hidden /></button>)}
    {actions.map(({ id, label, icon: Icon, run }) => <button key={`action:${id}`} type="button" className="cx-search-hub-row" onClick={() => choose(run)}><Icon size={17} aria-hidden /><span className="cx-search-hub-copy"><strong>{label}</strong><small>Ação</small></span></button>)}
  </section>;
}
