import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Check, FileDiff, GitCommitHorizontal, Minus, RefreshCw } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';
import { gitBranches, gitCheckout, gitCommit, gitCreateWorktree, gitDiff, gitFetch, gitHistory, gitPull, gitPush, gitShowFile, gitStage, gitStatus, gitUnstage, gitWorktrees, type GitBranch, type GitCommit, type GitStatus, type GitWorktree } from '../lib/runtime';

function formatCommitDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

export function GitPanel({ project, onOpenDiff }: { project: Project | null; onOpenDiff: (path: string, original: string) => void }) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [worktrees, setWorktrees] = useState<GitWorktree[]>([]);
  const [history, setHistory] = useState<GitCommit[]>([]);
  const [worktreePath, setWorktreePath] = useState('');
  const [worktreeBranch, setWorktreeBranch] = useState('');
  const [diff, setDiff] = useState('');
  const [stagedDiff, setStagedDiff] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [syncMessage, setSyncMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const refresh = async () => {
    if (!project) return;
    setLoading(true);
    setError('');
    try {
      const nextStatus = await gitStatus(project.path);
      setStatus(nextStatus);
      const [nextDiff, nextStagedDiff, nextBranches, nextWorktrees, nextHistory] = await Promise.all([gitDiff(project.path), gitDiff(project.path, true), gitBranches(project.path), gitWorktrees(project.path), gitHistory(project.path)]);
      setDiff(nextDiff);
      setStagedDiff(nextStagedDiff);
      setBranches(nextBranches);
      setWorktrees(nextWorktrees);
      setHistory(nextHistory);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível consultar o Git.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, [project?.id]);

  const sync = async (label: string, action: () => Promise<string>) => {
    if (!project) return;
    setLoading(true); setError(''); setSyncMessage('');
    try { await action(); setSyncMessage(`${label} concluído`); await refresh(); } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : `Não foi possível executar ${label.toLowerCase()}.`); } finally { setLoading(false); }
  };

  const toggleStage = async (path: string, staged: boolean) => {
    if (!project) return;
    setLoading(true);
    setError('');
    try {
      if (staged) await gitUnstage(project.path, path);
      else await gitStage(project.path, path);
      await refresh();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível atualizar o stage.');
      setLoading(false);
    }
  };

  const openDiff = async (path: string) => {
    if (!project) return;
    setLoading(true);
    setError('');
    try {
      onOpenDiff(path, await gitShowFile(project.path, path));
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível abrir o diff deste arquivo.');
    } finally {
      setLoading(false);
    }
  };

  const checkout = async (branch: string) => {
    if (!project || !branch || branch === status?.branch) return;
    setLoading(true);
    setError('');
    try {
      await gitCheckout(project.path, branch);
      await refresh();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível trocar de branch.');
      setLoading(false);
    }
  };

  const createWorktree = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || !worktreePath.trim() || !worktreeBranch.trim()) return;
    setLoading(true);
    setError('');
    try {
      await gitCreateWorktree(project.path, worktreePath, worktreeBranch);
      setWorktreePath('');
      setWorktreeBranch('');
      await refresh();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível criar o worktree.');
      setLoading(false);
    }
  };

  const commit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || !message.trim()) return;
    setLoading(true);
    try {
      await gitCommit(project.path, message);
      setMessage('');
      await refresh();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível criar o commit.');
      setLoading(false);
    }
  };

  if (!project) return <div className="empty-panel">Adicione um projeto para consultar o Git.</div>;
  return <section className="git-panel">
    <div className="git-toolbar">{branches.length > 0 ? <select className="git-branch-select" value={status?.branch ?? ''} onChange={(event) => void checkout(event.target.value)} disabled={loading} aria-label="Selecionar branch">{branches.map((branch) => <option key={branch.name} value={branch.name}>{branch.name}</option>)}</select> : <span className="branch-chip">{status?.branch ?? 'carregando'}</span>}<div className="git-sync-actions"><span className="git-sync-count" title={status?.upstream ? `Upstream: ${status.upstream}` : 'Sem upstream'}>{status?.upstream ? `${status.ahead}↑ ${status.behind}↓` : 'local'}</span><button className="icon-button" onClick={() => void sync('Fetch', () => gitFetch(project.path))} title="Fetch remoto" disabled={loading}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button><button className="icon-button" onClick={() => void sync('Pull', () => gitPull(project.path))} title="Pull fast-forward only" disabled={loading || !status?.upstream}><ArrowDown size={13} /></button><button className="icon-button" onClick={() => { if (window.confirm('Enviar os commits desta branch para origin?')) void sync('Push', () => gitPush(project.path)); }} title="Push para origin" disabled={loading}><ArrowUp size={13} /></button></div></div>
    {error && <p className="form-error git-error">{error}</p>}
    {syncMessage && <p className="git-sync-message">{syncMessage}</p>}
    <details className="git-worktrees"><summary>Worktrees · {worktrees.length}</summary><div className="git-worktree-list">{worktrees.map((worktree) => <div className="git-worktree-item" key={worktree.path}><span className="git-worktree-branch">{worktree.branch ?? (worktree.bare ? 'bare' : 'HEAD')}</span><span className="git-worktree-path">{worktree.path}</span></div>)}<form className="git-worktree-form" onSubmit={createWorktree}><input value={worktreeBranch} onChange={(event) => setWorktreeBranch(event.target.value)} placeholder="branch nova ou existente" /><input value={worktreePath} onChange={(event) => setWorktreePath(event.target.value)} placeholder="../worktrees/minha-branch" /><button className="secondary-button" disabled={loading || !worktreePath.trim() || !worktreeBranch.trim()}>Criar worktree</button></form></div></details>
    <details className="git-history"><summary>Histórico · {history.length}</summary><div className="git-history-list">{history.length ? history.map((commit) => <div className="git-history-item" key={commit.hash}><span className="git-history-hash">{commit.shortHash}</span><span className="git-history-subject" title={commit.subject}>{commit.subject}</span><span className="git-history-meta">{commit.author} · {formatCommitDate(commit.date)}</span></div>) : <p className="empty-panel">Nenhum commit encontrado.</p>}</div></details>
    {status?.changes.some((change) => change.conflicted) && <div className="git-conflict-banner">Há arquivos em conflito. Abra o diff de cada arquivo para revisar os marcadores e resolver no editor.</div>}
    <div className="git-changes">{status?.changes.length ? status.changes.map((change) => {
      const staged = change.indexStatus !== ' ' && change.indexStatus !== '?';
      return <div className={`git-change${change.conflicted ? ' conflicted' : ''}`} key={`${change.indexStatus}${change.worktreeStatus}${change.path}`}><span className="git-status-code">{change.indexStatus}{change.worktreeStatus}</span><span className="git-change-path" title={change.conflicted ? 'Arquivo em conflito' : undefined}>{change.path}</span><button className="icon-button git-stage-button" onClick={() => void openDiff(change.path)} title={change.conflicted ? 'Revisar conflito no editor' : 'Abrir diff'} disabled={loading}><FileDiff size={13} /></button><button className="icon-button git-stage-button" onClick={() => void toggleStage(change.path, staged)} title={staged ? 'Remover do stage' : 'Adicionar ao stage'} disabled={loading}>{staged ? <Minus size={13} /> : <Check size={13} />}</button></div>;
    }) : <p className="empty-panel">Working tree limpo.</p>}</div>
    <div className="git-diffes">{stagedDiff && <div className="git-diff-block"><span className="eyebrow">STAGED</span><pre className="git-diff">{stagedDiff}</pre></div>}{diff && <div className="git-diff-block"><span className="eyebrow">NÃO STAGED</span><pre className="git-diff">{diff}</pre></div>}</div>
    <form className="git-commit-form" onSubmit={commit}><input value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Mensagem do commit (apenas staged)" /><button className="primary-button" disabled={loading || !message.trim()}><GitCommitHorizontal size={14} />Commit</button></form>
  </section>;
}
