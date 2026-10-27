import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, CloudDownload, ExternalLink, GitBranch, GitPullRequest, ListTree, Loader2, Minus, MoreHorizontal, Plus, RefreshCw, Search, Undo2, Upload, X } from 'lucide-react';
import type { GitBranch as GitBranchInfo, GitCommit, GitHubAuthStatus, Project } from '@cactos-ide/shared-types';
import { gitBranches, gitCheckout, gitCommit, gitFetch, gitHistory, gitPull, gitPush, gitRemoteUrl, gitShowFile, gitStage, gitUnstage, githubAuthStatus, isTauriRuntime, runtimeErrorMessage } from '../../lib/runtime';
import { parseGitHubRemote } from '../../lib/git-remote';
import { openAppLink } from '../../lib/app-links';
import { gitCommitWithOptions, gitCompare, gitDiscard, gitFileDiff, gitIdentity, gitRefs, gitShowFileAt, type GitComparison, type GitIdentity, type GitRef } from '../../lib/workspace-tools';
import { readJson, writeJson } from '../../lib/safe-storage';
import { selectRepo, useRepoStatus } from '../../stores/repo-status-store';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { EmptyState } from '../shared/EmptyState';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../shared/Menu';
import { baseName } from '../../lib/file-tree';
import { CommitMessageAiDialog } from './CommitMessageAiDialog';
import { DiffPreviewDialog } from './DiffPreviewDialog';
import { GitChangesList } from './GitChangesList';
import { GitCommitComposer } from './GitCommitComposer';
import { HunkStageDialog } from './HunkStageDialog';
import { PullRequestDialog } from './PullRequestDialog';
import { branchState, buildChangeSections, matchesQuery, type ChangeItem, type SectionId } from './git-model';

type GitPanelProps = {
  project: Project | null;
  active: boolean;
  onOpenDiff: (path: string, original: string) => void;
  onOpenFile: (path: string, line?: number) => void;
};

type Confirmation = { title: string; description: string; confirmLabel: string; destructive?: boolean; run: () => Promise<void> };
type Filter = 'all' | SectionId;
const draftKey = (projectId: string) => `cactos-ide.commit-draft.v1:${projectId}`;

export function GitPanel({ project, active, onOpenDiff, onOpenFile }: GitPanelProps) {
  const repo = useRepoStatus(selectRepo(project?.id ?? null));
  const refreshRepo = useRepoStatus((state) => state.refresh);
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [history, setHistory] = useState<GitCommit[]>([]);
  const [identity, setIdentity] = useState<GitIdentity | null>(null);
  const [refs, setRefs] = useState<GitRef[]>([]);
  const [remoteUrl, setRemoteUrl] = useState<string | null | undefined>(undefined);
  const [github, setGithub] = useState<GitHubAuthStatus | null>(null);
  const [message, setMessage] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [asTree, setAsTree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [preview, setPreview] = useState<{ title: string; diff: string } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [hunkItem, setHunkItem] = useState<ChangeItem | null>(null);
  const [prOpen, setPrOpen] = useState(false);
  const [commitsOpen, setCommitsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareBase, setCompareBase] = useState('');
  const [comparison, setComparison] = useState<GitComparison | null>(null);
  const [comparing, setComparing] = useState(false);
  const remote = Boolean(project?.path.startsWith('ssh://'));

  const reload = useCallback(async () => {
    if (!project) return;
    await refreshRepo(project);
    const [branchList, historyList, who, refList, url] = await Promise.allSettled([gitBranches(project.path), gitHistory(project.path, 30), gitIdentity(project.path), gitRefs(project.path), gitRemoteUrl(project.path)]);
    setBranches(branchList.status === 'fulfilled' ? branchList.value : []);
    setHistory(historyList.status === 'fulfilled' ? historyList.value : []);
    setIdentity(who.status === 'fulfilled' ? who.value : null);
    setRefs(refList.status === 'fulfilled' ? refList.value : []);
    setRemoteUrl(url.status === 'fulfilled' ? url.value : null);
  }, [project, refreshRepo]);

  useEffect(() => {
    if (project && active) void reload();
  }, [project?.id, active]);  

  useEffect(() => {
    if (!project) return;
    setMessage(readJson<string>(draftKey(project.id), '', (value): value is string => typeof value === 'string'));
    setComparison(null);
    setCompareBase('');
    setError(null);
    setNotice(null);
    let cancelled = false;
    setGithub(null);
    void githubAuthStatus(project.path).then((auth) => !cancelled && setGithub(auth)).catch(() => !cancelled && setGithub({ installed: false, authenticated: false, user: null }));
    return () => { cancelled = true; };
  }, [project?.id]);  
  useEffect(() => {
    if (project) writeJson(draftKey(project.id), message);
  }, [project, message]);

  // Atualização reativa: mudanças em disco com debounce, apenas com a aba visível.
  useEffect(() => {
    if (!project || !active || !isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;
    void import('@tauri-apps/api/event').then(({ listen }) =>
      listen<{ projectPath: string }>('file-change', (event) => {
        if (event.payload.projectPath !== project.path) return;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void refreshRepo(project), 700);
      }).then((cleanup) => { if (disposed) cleanup(); else unlisten = cleanup; }),
    );
    return () => { disposed = true; window.clearTimeout(timer); unlisten?.(); };
  }, [project, active, refreshRepo]);

  const status = repo.status;
  const branch = branchState(status?.branch);
  const sections = useMemo(() => buildChangeSections(status?.changes ?? [], repo.staged, repo.unstaged), [status, repo.staged, repo.unstaged]);
  const counts = useMemo(() => Object.fromEntries(sections.map((section) => [section.id, section.items.length])) as Partial<Record<SectionId, number>>, [sections]);
  const visibleSections = useMemo(
    () => sections.filter((section) => filter === 'all' || section.id === filter).map((section) => ({ ...section, items: section.items.filter((item) => matchesQuery(item, query)) })).filter((section) => section.items.length > 0),
    [sections, filter, query],
  );
  const stagedItems = sections.find((section) => section.id === 'staged')?.items ?? [];
  const changedFiles = status?.changes.length ?? 0;
  const pendingItems = sections.filter((section) => section.id === 'unstaged' || section.id === 'untracked').flatMap((section) => section.items);
  const hasRemote = Boolean(remoteUrl);
  const parsedRemote = parseGitHubRemote(remoteUrl);
  const notRepo = repo.error && !status;
  const totals = useMemo(() => sections.filter((section) => section.id === 'staged' || section.id === 'unstaged').flatMap((section) => section.items).reduce((sum, item) => ({ additions: sum.additions + (item.additions ?? 0), deletions: sum.deletions + (item.deletions ?? 0) }), { additions: 0, deletions: 0 }), [sections]);
  const webUrl = parsedRemote ? `https://github.com/${parsedRemote.owner}/${parsedRemote.repo}${branch.type === 'normal' && status?.upstream ? `/tree/${encodeURIComponent(branch.branch).replaceAll('%2F', '/')}` : ''}` : null;
  const upstreamLabel = status?.upstream ?? null;

  const act = async (label: string, action: () => Promise<unknown>, successText?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(successText ?? `${label} concluído`);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, `Não foi possível executar: ${label.toLowerCase()}.`));
    } finally {
      setBusy(false);
      await reload();
    }
  };

  const stage = (items: ChangeItem[]) => void act('Stage', async () => { for (const item of items) await gitStage(project!.path, item.path); });
  const unstage = (items: ChangeItem[]) => void act('Remover do stage', async () => { for (const item of items) await gitUnstage(project!.path, item.path); });
  const discard = (items: ChangeItem[]) =>
    setConfirmation({
      title: items.length === 1 ? 'Descartar alterações?' : `Descartar ${items.length} arquivos?`,
      description: `As alterações locais de ${items.length === 1 ? `“${items[0].path}”` : `${items.length} arquivos (${items.slice(0, 3).map((item) => baseName(item.path)).join(', ')}${items.length > 3 ? '…' : ''})`} serão perdidas${items.some((item) => item.kind === 'untracked') ? '; arquivos não rastreados serão APAGADOS do disco' : ''}. Não há como desfazer.`,
      confirmLabel: 'Descartar',
      destructive: true,
      run: () => act('Descartar', async () => { for (const item of items) await gitDiscard(project!.path, item.path, item.kind === 'untracked'); }),
    });

  const openItem = async (item: ChangeItem) => {
    if (!project) return;
    if (item.kind === 'conflict') return onOpenFile(item.path);
    if (item.badge.letter === 'D') return preview_(item);
    try {
      const original = item.kind === 'untracked' || item.badge.letter === 'A' ? '' : await gitShowFile(project.path, item.path).catch(() => '');
      onOpenDiff(item.path, original);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível abrir o diff.'));
    }
  };
  const preview_ = async (item: ChangeItem) => {
    if (!project) return;
    try {
      setPreview({ title: `Diff de ${item.path}`, diff: await gitFileDiff(project.path, item.path, item.kind === 'staged') });
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível ler o diff.'));
    }
  };

  const commit = ({ amend, push }: { amend: boolean; push: boolean }) => {
    if (!project) return;
    const execute = () => act(amend ? 'Alterar commit' : 'Commit', async () => {
      if (amend) await gitCommitWithOptions(project.path, message, true);
      else await gitCommit(project.path, message);
      setMessage('');
      if (push) await gitPush(project.path);
    }, push ? 'Commit criado e enviado' : amend ? 'Commit alterado' : 'Commit criado');
    if (amend || push)
      setConfirmation({
        title: amend ? 'Alterar o último commit?' : 'Criar commit e enviar?',
        description: `${amend ? 'O último commit (ainda não enviado) será reescrito com a nova mensagem e os arquivos em stage. ' : ''}${push ? `O commit será enviado para ${upstreamLabel ?? 'origin'} agora.` : ''}`.trim(),
        confirmLabel: amend ? 'Alterar commit' : 'Commit e enviar',
        run: execute,
      });
    else void execute();
  };

  const remoteOperation = (kind: 'fetch' | 'pull' | 'push') => {
    if (!project) return;
    const copy = {
      fetch: { title: 'Buscar do remoto?', description: `A Cactos vai contatar ${remoteUrl ?? 'o remoto'} para baixar referências (git fetch --all --prune). Nada muda nos seus arquivos.`, label: 'Buscar', run: () => gitFetch(project.path) },
      pull: { title: 'Atualizar com pull?', description: 'Executa git pull --ff-only: só avança se não houver divergência e não faz merge automático.', label: 'Pull', run: () => gitPull(project.path) },
      push: { title: 'Enviar commits (push)?', description: `Envia a branch ${status?.branch ?? ''} para ${upstreamLabel ?? 'origin'}. Sem force push.`, label: 'Enviar', run: () => gitPush(project.path) },
    }[kind];
    setConfirmation({ title: copy.title, description: copy.description, confirmLabel: copy.label, run: () => act(copy.label, copy.run) });
  };

  const checkout = (name: string) => void act(`Trocar para ${name}`, () => gitCheckout(project!.path, name));

  const compare = async () => {
    if (!project || !compareBase) return;
    setComparing(true);
    setError(null);
    try {
      setComparison(await gitCompare(project.path, compareBase));
    } catch (caught) {
      setComparison(null);
      setError(runtimeErrorMessage(caught, 'Não foi possível comparar com a base.'));
    } finally {
      setComparing(false);
    }
  };
  const openCompared = async (path: string, letter: string) => {
    if (!project || !comparison) return;
    if (letter === 'D') return setError('Este arquivo foi excluído na branch; não há versão atual para abrir no editor.');
    onOpenDiff(path, letter === 'A' ? '' : await gitShowFileAt(project.path, comparison.mergeBase, path).catch(() => ''));
  };

  if (!project) return <EmptyState icon={<GitBranch size={18} />} title="Nenhum projeto" description="Adicione um projeto para consultar o Git." />;
  if (notRepo) return <EmptyState icon={<GitBranch size={18} />} title="Git indisponível" description={`${repo.error} Este projeto pode não ser um repositório Git.`} action={<button type="button" className="cx-button" onClick={() => void reload()}>Tentar de novo</button>} />;

  const baseChoices = refs.filter((ref) => ref.kind !== 'tag' && ref.name !== status?.branch).map((ref) => ref.name);
  const prBlockers = [
    ...(!hasRemote ? ['Este repositório não tem remote origin.'] : []),
    ...(branch.type !== 'normal' ? ['Faça checkout de uma branch para abrir um PR.'] : []),
    ...(branch.type === 'normal' && !status?.upstream ? ['A branch ainda não foi enviada ao remoto. Use Enviar (push) antes.'] : []),
    ...((status?.ahead ?? 0) > 0 ? [`Há ${status?.ahead} commit(s) ainda não enviados. Envie antes de criar o PR.`] : []),
  ];
  const canAmend = history.length > 0 && !remote && (!status?.upstream || (status?.ahead ?? 0) > 0);
  const filters: Array<[Filter, string]> = [['all', `Todos ${changedFiles}`], ['staged', `Staged ${counts.staged ?? 0}`], ['unstaged', `Não staged ${counts.unstaged ?? 0}`], ['untracked', `Novos ${counts.untracked ?? 0}`], ['conflict', `Conflitos ${counts.conflict ?? 0}`]];

  return (
    <section className="cx-git" aria-label="Controle de versão">
      <header className="cx-git-header cx-git-header--orca">
        <div className="cx-git-row cx-git-row--top">
          <button type="button" className="cx-button cx-button--sm cx-git-pr" disabled={!github?.authenticated || !hasRemote || branch.type !== 'normal'} title={!github?.authenticated ? 'Conecte o GitHub CLI (gh auth login)' : !hasRemote ? 'Sem remote origin' : undefined} onClick={() => setPrOpen(true)}>
            <GitPullRequest size={13} aria-hidden /> Criar PR
          </button>
          <span className="cx-spacer" />
          <IconButton label="Filtrar alterações" size="sm" active={searchOpen} aria-pressed={searchOpen} onClick={() => setSearchOpen((value) => !value)}><Search size={14} aria-hidden /></IconButton>
          <Menu
            label="Mais ações do repositório"
            align="end"
            width={270}
            trigger={({ open, toggle, ref, menuId }) => (
              <IconButton ref={ref} label="Mais ações do repositório" size="sm" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><MoreHorizontal size={14} aria-hidden /></IconButton>
            )}
          >
            {(close) => (
              <>
                <MenuItem icon={<RefreshCw size={13} />} onSelect={() => { close(); void reload(); }}>Atualizar status do Git</MenuItem>
                <MenuSeparator />
                <MenuItem icon={<CloudDownload size={13} />} disabled={busy || !hasRemote} onSelect={() => { close(); remoteOperation('fetch'); }}>Buscar do remoto (fetch)…</MenuItem>
                <MenuItem icon={<ArrowDown size={13} />} disabled={busy || !hasRemote || !status?.upstream} onSelect={() => { close(); remoteOperation('pull'); }}>Atualizar com pull (ff-only)…</MenuItem>
                <MenuItem icon={<Upload size={13} />} disabled={busy || !hasRemote || branch.type !== 'normal'} onSelect={() => { close(); remoteOperation('push'); }}>Enviar commits (push)…</MenuItem>
                <MenuSeparator />
                <MenuItem icon={<ListTree size={13} />} onSelect={() => { close(); setAsTree((value) => !value); }}>{asTree ? 'Ver como lista' : 'Ver como árvore'}</MenuItem>
                <MenuItem icon={<GitBranch size={13} />} onSelect={() => { close(); setCompareOpen((value) => !value); }}>Comparar com uma branch base</MenuItem>
              </>
            )}
          </Menu>
        </div>
        <div className="cx-git-row">
          <Menu
            label="Trocar de branch"
            width={260}
            trigger={({ open, toggle, ref, menuId }) => (
              <button ref={ref} type="button" className="cx-git-branch" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle} title="Trocar de branch">
                <GitBranch size={13} aria-hidden />
                <strong className="cx-truncate">{branch.type === 'detached' ? 'HEAD desanexado' : branch.branch}</strong>
                <ChevronDown size={12} aria-hidden />
              </button>
            )}
          >
            {(close) => (
              <>
                <MenuLabel>Branches locais</MenuLabel>
                {branches.map((item) => <MenuItem key={item.name} role="menuitemradio" checked={item.current} trailing={item.current ? '✓' : undefined} onSelect={() => { close(); if (!item.current) checkout(item.name); }}>{item.name}</MenuItem>)}
                {branches.length === 0 && <div className="cx-menu-empty">Nenhuma branch ainda</div>}
              </>
            )}
          </Menu>
          <span className="cx-spacer" />
          {totals.additions + totals.deletions > 0 && <span className="cx-git-totals" title="Linhas adicionadas e removidas nas alterações"><span className="is-add">+{totals.additions}</span> <span className="is-del">−{totals.deletions}</span></span>}
        </div>
        <div className="cx-git-row">
          <span className="cx-git-upstream cx-truncate" title={upstreamLabel ?? 'Sem upstream configurado'}>{upstreamLabel ? `→ ${upstreamLabel}` : branch.type === 'normal' ? 'sem upstream' : ''}</span>
          {(status?.ahead ?? 0) > 0 && <span className="cx-chip" title="Commits à frente do upstream"><ArrowUp size={10} aria-hidden /> {status?.ahead}</span>}
          {(status?.behind ?? 0) > 0 && <span className="cx-chip" title="Commits atrás do upstream"><ArrowDown size={10} aria-hidden /> {status?.behind}</span>}
          <span className="cx-spacer" />
          {webUrl && <IconButton label="Abrir o repositório no navegador" size="sm" onClick={() => void openAppLink(webUrl)}><ExternalLink size={13} aria-hidden /></IconButton>}
        </div>
        {branch.type === 'no-commits' && <p className="cx-hint cx-pad" role="note">Repositório sem commits: o primeiro commit criará a branch <code>{branch.branch}</code>.</p>}
        {branch.type === 'detached' && <p className="cx-hint cx-pad" role="note">HEAD desanexado: commits feitos aqui não pertencem a nenhuma branch. Crie ou troque de branch antes.</p>}
        {!hasRemote && remoteUrl !== undefined && branch.type !== 'no-commits' && <p className="cx-hint cx-pad" role="note">Sem remote origin: fetch, pull, push e PR estão indisponíveis.</p>}
        {parsedRemote && <p className="cx-hint cx-pad cx-truncate" title={remoteUrl ?? undefined}>{parsedRemote.owner}/{parsedRemote.repo}</p>}
        {error && <p role="alert" className="cx-form-error cx-pad">{error}</p>}
        {notice && !error && <p role="status" className="cx-git-notice">{notice}</p>}
        {sections.some((section) => section.id === 'conflict') && <p role="alert" className="cx-git-conflict">Há arquivos em conflito. Abra cada um no editor, resolva os marcadores e adicione ao stage.</p>}
      </header>

      <div className="cx-git-compose">
        <GitCommitComposer
          message={message}
          onMessage={setMessage}
          stagedCount={stagedItems.length}
          pendingCount={(counts.unstaged ?? 0) + (counts.untracked ?? 0)}
          conflicts={counts.conflict ?? 0}
          ahead={status?.ahead ?? 0}
          behind={status?.behind ?? 0}
          hasUpstream={Boolean(status?.upstream)}
          hasRemote={hasRemote}
          branchNormal={branch.type === 'normal'}
          hasCommits={history.length > 0}
          identity={identity}
          busy={busy}
          canPush={hasRemote && !remote}
          canAmend={canAmend}
          amendReason={remote ? 'Indisponível em projetos SSH' : history.length === 0 ? 'Não há commit anterior' : !canAmend ? 'O último commit já foi enviado ao remoto' : null}
          onGenerate={() => setAiOpen(true)}
          onCommit={commit}
          onStageAll={() => stage(pendingItems)}
          onUnstageAll={() => unstage(stagedItems)}
          onPush={() => remoteOperation('push')}
          onPull={() => remoteOperation('pull')}
          onFetch={() => remoteOperation('fetch')}
        />
      </div>
      <div className="cx-git-changes-head">
        <span className="cx-section-title">ALTERAÇÕES</span><span className="cx-count">{changedFiles}</span>
        <span className="cx-spacer" />
        <IconButton label="Descartar todas as alterações não staged…" size="sm" disabled={busy || pendingItems.length === 0} onClick={() => discard(pendingItems)}><Undo2 size={13} aria-hidden /></IconButton>
        <IconButton label="Remover tudo do stage" size="sm" disabled={busy || stagedItems.length === 0} onClick={() => unstage(stagedItems)}><Minus size={13} aria-hidden /></IconButton>
        <IconButton label="Colocar tudo em stage" size="sm" disabled={busy || pendingItems.length === 0} onClick={() => stage(pendingItems)}><Plus size={13} aria-hidden /></IconButton>
      </div>
      {searchOpen && (
        <>
          <div className="cx-git-filters" role="radiogroup" aria-label="Filtrar alterações">
            {filters.filter(([id]) => id === 'all' || (counts[id as SectionId] ?? 0) > 0 || filter === id).map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={filter === id} data-active={filter === id || undefined} onClick={() => setFilter(id)}>{label}</button>
            ))}
          </div>
          <div className="cx-search-input cx-search-input--compact">
            <Search size={13} aria-hidden />
            <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filtrar alterações" aria-label="Filtrar alterações por caminho" />
            {query && <button type="button" className="cx-clear" aria-label="Limpar filtro" onClick={() => setQuery('')}><X size={12} aria-hidden /></button>}
          </div>
        </>
      )}
      <div className="cx-git-changes">
        {repo.loading && !status ? <p className="cx-hint cx-pad"><Loader2 size={12} className="cx-spin" aria-hidden /> Carregando…</p> : visibleSections.length === 0 ? (
          <EmptyState title={changedFiles === 0 ? 'Working tree limpo' : 'Nenhuma alteração corresponde ao filtro'} description={changedFiles === 0 ? 'Não há alterações para commit.' : 'Ajuste o filtro ou a busca.'} />
        ) : (
          <GitChangesList sections={visibleSections} asTree={asTree} busy={busy} onOpen={(item) => void openItem(item)} onPreview={(item) => void preview_(item)} onHunks={setHunkItem} onStage={stage} onUnstage={unstage} onDiscard={discard} />
        )}
      </div>

      <div className="cx-git-bottom">
        {compareOpen && (
          <div className="cx-git-compare">
            <div className="cx-git-compare-controls">
              <select className="cx-select cx-select--inline" aria-label="Branch base da comparação" value={compareBase} onChange={(event) => setCompareBase(event.target.value)}>
                <option value="">Escolher base…</option>
                {baseChoices.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <button type="button" className="cx-button cx-button--sm" disabled={!compareBase || comparing || remote} title={remote ? 'Indisponível em projetos SSH' : 'Compara localmente, sem rede'} onClick={() => void compare()}>{comparing ? <Loader2 size={12} className="cx-spin" aria-hidden /> : null} {comparison ? 'Atualizar comparação' : 'Comparar'}</button>
            </div>
            {comparison && (
              <ul className="cx-git-compare-list" aria-label={`Arquivos alterados em relação a ${comparison.base}`}>
                {comparison.files.length === 0 && <li className="cx-muted cx-pad">Sem diferenças em relação a {comparison.base}.</li>}
                {comparison.files.map((file) => (
                  <li key={file.path}>
                    <button type="button" onClick={() => void openCompared(file.path, file.status)} title={file.path}>
                      <span className="cx-git-badge" data-tone={file.status === 'A' ? 'added' : file.status === 'D' ? 'deleted' : file.status === 'R' ? 'renamed' : 'modified'}>{file.status}</span>
                      <span className="cx-truncate">{file.path}</span>
                      <span className="cx-git-stat">{file.additions ? <span className="is-add">+{file.additions}</span> : null}{file.deletions ? <span className="is-del">−{file.deletions}</span> : null}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="cx-hint cx-pad">Mostra os commits da branch desde o ancestral comum com a base. Use Buscar do remoto para atualizar as referências.</p>
          </div>
        )}
        <button type="button" className="cx-git-section-toggle cx-git-commits-toggle" aria-expanded={commitsOpen} onClick={() => setCommitsOpen((value) => !value)}>
          {commitsOpen ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}<span>Commits</span><span className="cx-count">{history.length}</span>
        </button>
        {commitsOpen && (
          <ul className="cx-git-commits" aria-label="Commits recentes">
            {history.length === 0 && <li className="cx-muted cx-pad">Nenhum commit ainda.</li>}
            {history.map((item) => <li key={item.hash} title={`${item.author} · ${item.date}`}><code>{item.shortHash}</code><span className="cx-truncate">{item.subject}</span></li>)}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={confirmation !== null}
        title={confirmation?.title ?? ''}
        description={confirmation?.description ?? ''}
        confirmLabel={confirmation?.confirmLabel}
        destructive={confirmation?.destructive}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => { const current = confirmation; setConfirmation(null); void current?.run(); }}
      />
      <HunkStageDialog open={hunkItem !== null} project={project} item={hunkItem} onClose={() => setHunkItem(null)} onChanged={() => void reload()} />
      <DiffPreviewDialog open={preview !== null} title={preview?.title ?? ''} diff={preview?.diff ?? ''} onClose={() => setPreview(null)} />
      <CommitMessageAiDialog open={aiOpen} project={project} stagedPaths={stagedItems.map((item) => item.path)} onClose={() => setAiOpen(false)} onUse={setMessage} />
      <PullRequestDialog
        open={prOpen}
        project={project}
        head={branch.type === 'normal' ? branch.branch : ''}
        baseOptions={[...new Set(refs.filter((ref) => ref.kind === 'branch').map((ref) => ref.name))]}
        defaultTitle={history[0]?.subject ?? ''}
        blockers={prBlockers}
        repositoryLabel={parsedRemote ? `${parsedRemote.owner}/${parsedRemote.repo}` : (remoteUrl ?? '—')}
        onClose={() => setPrOpen(false)}
        onCreated={(pullRequest) => setNotice(`Pull request #${pullRequest.number} criado${pullRequest.url ? `: ${pullRequest.url}` : ''}`)}
      />
    </section>
  );
}
