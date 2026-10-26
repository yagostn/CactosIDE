import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ChevronDown, GitBranch, GitPullRequest, Loader2, Search, Sparkles, Type } from 'lucide-react';
import type { AgentAdapterInfo, GitBranch as GitBranchInfo, GitHubPullRequest, GitStatus, GitWorktree, Project } from '@cactos-ide/shared-types';
import { agentDisplayName, projectHostId, samePath } from '../../lib/agent-meta';
import { detectAgents, gitBranches, gitCreateWorktree, gitFetch, gitStatus, gitWorktrees, githubAuthStatus, githubPullRequests, runtimeErrorMessage, type GitHubAuthStatus } from '../../lib/runtime';
import { defaultWorktreeFolder, resolveSmartInput, resolveWorktreePath, slugifyBranch, validateBranchName } from '../../lib/worktree-naming';
import { formatShortcut } from '../../lib/platform';
import { Modal } from '../shared/Modal';

type CreationMode = 'smart' | 'github' | 'branch' | 'name';
export type WorktreeCreated = { project: Project; worktree: GitWorktree; openTerminal: boolean; agentProvider: 'codex' | 'claude' | 'gemini' | null };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: Project[];
  initialProjectId: string | null;
  onCreated: (result: WorktreeCreated) => void | Promise<void>;
};

const MODES: Array<{ id: CreationMode; label: string; icon: typeof Sparkles }> = [
  { id: 'smart', label: 'Inteligente', icon: Sparkles },
  { id: 'github', label: 'GitHub', icon: GitPullRequest },
  { id: 'branch', label: 'Branch', icon: GitBranch },
  { id: 'name', label: 'Nome', icon: Type },
];
const PROVIDERS = ['codex', 'claude', 'gemini'] as const;

export function CreateWorktreeDialog({ open, onOpenChange, projects, initialProjectId, onCreated }: Props) {
  const [projectId, setProjectId] = useState<string>(initialProjectId ?? projects[0]?.id ?? '');
  const project = projects.find((candidate) => candidate.id === projectId) ?? null;
  const remote = project ? projectHostId(project.path) !== 'local' : false;

  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [worktrees, setWorktrees] = useState<GitWorktree[]>([]);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [auth, setAuth] = useState<GitHubAuthStatus | null>(null);
  const [pullRequests, setPullRequests] = useState<GitHubPullRequest[] | null>(null);
  const [agents, setAgents] = useState<AgentAdapterInfo[]>([]);
  const [loading, setLoading] = useState(false);

  const [mode, setMode] = useState<CreationMode>('smart');
  const [baseRef, setBaseRef] = useState('');
  const [query, setQuery] = useState('');
  const [selectedBranch, setSelectedBranch] = useState('');
  const [selectedPr, setSelectedPr] = useState<number | null>(null);
  const [agent, setAgent] = useState<'' | 'codex' | 'claude' | 'gemini'>('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [folder, setFolder] = useState('');
  const [openTerminal, setOpenTerminal] = useState(true);
  const [createMore, setCreateMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setProjectId(initialProjectId ?? projects[0]?.id ?? '');
    setMode('smart');
    setQuery('');
    setSelectedBranch('');
    setSelectedPr(null);
    setAgent('');
    setFolder('');
    setError(null);
    setAdvancedOpen(false);
  }, [open, initialProjectId, projects]);

  useEffect(() => {
    if (!open || !project || remote) return;
    let cancelled = false;
    setLoading(true);
    setPullRequests(null);
    setAuth(null);
    void Promise.allSettled([gitBranches(project.path), gitWorktrees(project.path), gitStatus(project.path), githubAuthStatus(project.path), detectAgents(project.path)]).then(
      ([branchList, worktreeList, statusInfo, authInfo, agentList]) => {
        if (cancelled) return;
        const list = branchList.status === 'fulfilled' ? branchList.value : [];
        setBranches(list);
        setBaseRef((current) => (current && list.some((branch) => branch.name === current) ? current : (list.find((branch) => branch.current)?.name ?? list[0]?.name ?? '')));
        setWorktrees(worktreeList.status === 'fulfilled' ? worktreeList.value : []);
        setStatus(statusInfo.status === 'fulfilled' ? statusInfo.value : null);
        setAuth(authInfo.status === 'fulfilled' ? authInfo.value : null);
        setAgents(agentList.status === 'fulfilled' ? agentList.value.filter((adapter) => adapter.installed) : []);
        setLoading(false);
        if (authInfo.status === 'fulfilled' && authInfo.value.authenticated)
          void githubPullRequests(project.path).then((prs) => !cancelled && setPullRequests(prs)).catch(() => !cancelled && setPullRequests(null));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, project?.path, remote]);

  const smart = useMemo(() => (mode === 'smart' ? resolveSmartInput(query, branches, pullRequests) : null), [mode, query, branches, pullRequests]);
  const pr = mode === 'github' ? (pullRequests?.find((candidate) => candidate.number === selectedPr) ?? null) : smart?.kind === 'pr' ? smart.pr : null;

  const target: { branch: string; existing: boolean; pr: GitHubPullRequest | null } | null = useMemo(() => {
    if (mode === 'github') return pr ? { branch: pr.headRefName, existing: branches.some((branch) => branch.name === pr.headRefName), pr } : null;
    if (mode === 'branch') return selectedBranch ? { branch: selectedBranch, existing: true, pr: null } : null;
    if (mode === 'name') {
      const slug = slugifyBranch(query);
      return slug ? { branch: slug, existing: branches.some((branch) => branch.name === slug), pr: null } : null;
    }
    if (!smart || smart.kind === 'error') return null;
    return { branch: smart.branch, existing: branches.some((branch) => branch.name === smart.branch), pr: smart.kind === 'pr' ? smart.pr : null };
  }, [mode, pr, selectedBranch, query, smart, branches]);

  const folderName = folder.trim() || (target && project ? defaultWorktreeFolder(project.path, target.branch) : '');
  const resolvedPath = project && folderName ? resolveWorktreePath(project.path, folderName) : '';

  const problem = useMemo(() => {
    if (!project) return 'Selecione um projeto.';
    if (remote) return 'Worktrees em hosts SSH ainda não são suportados pelo backend.';
    if (mode === 'smart' && smart?.kind === 'error') return smart.message;
    if (!target) return null;
    const branchProblem = validateBranchName(target.branch);
    if (branchProblem) return branchProblem;
    const inUse = worktrees.find((worktree) => worktree.branch?.replace(/^refs\/heads\//, '') === target.branch);
    if (inUse) return `A branch “${target.branch}” já está aberta em outro worktree (${inUse.path}).`;
    if (resolvedPath && worktrees.some((worktree) => samePath(worktree.path, resolvedPath))) return 'Já existe um worktree nesse caminho.';
    if (!target.existing && !baseRef) return 'Escolha a branch base.';
    return null;
  }, [project, remote, mode, smart, target, worktrees, resolvedPath, baseRef]);

  const ready = Boolean(project && target && !problem && !busy && !loading);
  const dirtyCount = status ? status.changes.length : 0;

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!ready || !project || !target) return;
    setBusy(true);
    setError(null);
    try {
      let base: string | null = target.existing ? null : baseRef;
      if (target.pr && !target.existing) {
        await gitFetch(project.path);
        base = `origin/${target.pr.headRefName}`;
      }
      const worktree = await gitCreateWorktree(project.path, folderName, target.branch, base);
      await onCreated({ project, worktree, openTerminal, agentProvider: agent || null });
      if (createMore) {
        setQuery('');
        setSelectedBranch('');
        setSelectedPr(null);
        setFolder('');
        setWorktrees(await gitWorktrees(project.path).catch(() => worktrees));
      } else onOpenChange(false);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível criar o worktree.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={(next) => !busy && onOpenChange(next)} title="Criar worktree" width={600}>
      <form className="cx-form" onSubmit={(event) => void submit(event)} onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit(); }} noValidate>
        <label className="cx-field">
          <span className="cx-label">Projeto</span>
          <select className="cx-select" value={projectId} disabled={busy} onChange={(event) => setProjectId(event.target.value)}>
            {projects.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
          </select>
        </label>

        <div className="cx-field">
          <span className="cx-label">Executar em</span>
          <div className="cx-readonly">
            <strong>{remote ? 'Host SSH' : 'Local'}</strong>
            <span className="cx-mono cx-truncate" title={project?.path}>{project?.path}</span>
          </div>
        </div>

        <div className="cx-field-row">
          <span className="cx-label">Criar a partir de <small>(opcional)</small></span>
          <select className="cx-select cx-select--inline cx-mono" aria-label="Branch base" value={baseRef} disabled={busy || branches.length === 0} onChange={(event) => setBaseRef(event.target.value)}>
            {branches.map((branch) => <option key={branch.name} value={branch.name}>{branch.name}</option>)}
          </select>
        </div>

        <div role="tablist" aria-label="Modo de criação" className="cx-tabs">
          {MODES.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={mode === id} data-active={mode === id || undefined} onClick={() => { setMode(id); setError(null); }}>
              <Icon size={14} aria-hidden /> {label}
            </button>
          ))}
        </div>

        {mode === 'smart' && (
          <>
            <div className="cx-search-input">
              <Search size={15} aria-hidden />
              <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Digite um nome, #1234, branch ou URL de PR do GitHub" aria-label="Nome, número de PR ou branch" spellCheck={false} />
            </div>
            <p className="cx-hint">
              {smart?.kind === 'pr' && `PR #${smart.pr.number}: ${smart.pr.title} → branch ${smart.branch}`}
              {smart?.kind === 'branch' && `Branch existente: ${smart.branch}`}
              {smart?.kind === 'name' && `Nova branch: ${smart.branch}`}
              {!smart && 'Resolução local (sem IA): reconhece branches existentes, #número de PR e URLs de PR do GitHub. Sugestão de nome por IA indisponível.'}
            </p>
          </>
        )}
        {mode === 'github' && (
          <div className="cx-list" role="listbox" aria-label="Pull Requests abertos">
            {!auth?.authenticated && <p className="cx-hint" role="status">Conecte o GitHub CLI (<code>gh auth login</code>) para listar Pull Requests deste repositório.</p>}
            {auth?.authenticated && pullRequests === null && <p className="cx-hint">Carregando Pull Requests…</p>}
            {pullRequests?.length === 0 && <p className="cx-hint">Nenhum Pull Request aberto.</p>}
            {pullRequests?.map((candidate) => (
              <button key={candidate.number} type="button" role="option" aria-selected={selectedPr === candidate.number} data-active={selectedPr === candidate.number || undefined} onClick={() => setSelectedPr(candidate.number)}>
                <strong>#{candidate.number}</strong> <span className="cx-truncate">{candidate.title}</span> <small className="cx-mono">{candidate.headRefName}</small>
              </button>
            ))}
            {pullRequests && pullRequests.length > 0 && <p className="cx-hint">PRs de forks não são suportados: apenas branches presentes em <code>origin</code>.</p>}
          </div>
        )}
        {mode === 'branch' && (
          <div className="cx-list" role="listbox" aria-label="Branches locais">
            {branches.length === 0 && <p className="cx-hint">Nenhuma branch local encontrada.</p>}
            {branches.map((branch) => {
              const taken = worktrees.some((worktree) => worktree.branch?.replace(/^refs\/heads\//, '') === branch.name);
              return (
                <button key={branch.name} type="button" role="option" aria-selected={selectedBranch === branch.name} disabled={taken} title={taken ? 'Já aberta em outro worktree' : undefined} data-active={selectedBranch === branch.name || undefined} onClick={() => setSelectedBranch(branch.name)}>
                  <GitBranch size={13} aria-hidden /> <span className="cx-mono cx-truncate">{branch.name}</span> {taken && <small>em uso</small>}
                </button>
              );
            })}
          </div>
        )}
        {mode === 'name' && (
          <label className="cx-field">
            <span className="cx-label">Nome da nova branch</span>
            <input className="cx-input" autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ex.: corrige login" spellCheck={false} />
            {target && <span className="cx-hint">Branch: <code>{target.branch}</code></span>}
          </label>
        )}

        <label className="cx-field">
          <span className="cx-label">Agente <small>(opcional)</small></span>
          <select className="cx-select" value={agent} disabled={busy || agents.length === 0} onChange={(event) => setAgent(event.target.value as typeof agent)}>
            <option value="">Nenhum</option>
            {PROVIDERS.filter((provider) => agents.some((adapter) => adapter.provider === provider || adapter.id === provider)).map((provider) => <option key={provider} value={provider}>{agentDisplayName(provider)}</option>)}
          </select>
          {agents.length === 0 && !loading && <span className="cx-hint">Nenhum CLI de agente instalado foi detectado.</span>}
          {agent && <span className="cx-hint">Abre um Chat com {agentDisplayName(agent)} dentro do novo worktree.</span>}
        </label>

        <button type="button" className="cx-disclosure" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((current) => !current)}>
          Avançado <ChevronDown size={14} aria-hidden data-open={advancedOpen || undefined} />
        </button>
        {advancedOpen && (
          <div className="cx-advanced">
            <label className="cx-field">
              <span className="cx-label">Pasta do worktree</span>
              <input className="cx-input cx-mono" value={folder} onChange={(event) => setFolder(event.target.value)} placeholder={target && project ? defaultWorktreeFolder(project.path, target.branch) : 'nome-da-pasta'} spellCheck={false} />
              <span className="cx-hint">Caminho final: <code>{resolvedPath || '—'}</code></span>
            </label>
            <label className="cx-check"><input type="checkbox" checked={openTerminal} onChange={(event) => setOpenTerminal(event.target.checked)} /> Abrir um terminal no worktree ao criar</label>
          </div>
        )}
        {dirtyCount > 0 && <p className="cx-hint" role="note">O projeto tem {dirtyCount} alteraç{dirtyCount === 1 ? 'ão' : 'ões'} não commitada{dirtyCount === 1 ? '' : 's'}; elas não são copiadas para o novo worktree.</p>}
        {(problem && target) || (problem && mode === 'smart' && smart?.kind === 'error') ? <p role="alert" className="cx-form-error">{problem}</p> : null}
        {remote && <p role="alert" className="cx-form-error">{problem}</p>}
        {error && <p role="alert" className="cx-form-error">{error}</p>}

        <div className="cx-modal-footer cx-modal-footer--split">
          <label className="cx-switch-label">
            <input type="checkbox" role="switch" checked={createMore} onChange={(event) => setCreateMore(event.target.checked)} /> Criar mais
          </label>
          <button type="submit" className="cx-button cx-button--primary" disabled={!ready}>
            {busy && <Loader2 className="cx-spin" size={14} aria-hidden />} Criar worktree <kbd>{formatShortcut('Mod', '↵')}</kbd>
          </button>
        </div>
      </form>
    </Modal>
  );
}
