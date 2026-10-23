import { useEffect, useState } from 'react';
import { Check, FileDiff, GitCommitHorizontal, Minus, RefreshCw } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';
import { gitCommit, gitDiff, gitShowFile, gitStage, gitStatus, gitUnstage, type GitStatus } from '../lib/runtime';

export function GitPanel({ project, onOpenDiff }: { project: Project | null; onOpenDiff: (path: string, original: string) => void }) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [diff, setDiff] = useState('');
  const [stagedDiff, setStagedDiff] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const refresh = async () => {
    if (!project) return;
    setLoading(true);
    setError('');
    try {
      const nextStatus = await gitStatus(project.path);
      setStatus(nextStatus);
      const [nextDiff, nextStagedDiff] = await Promise.all([gitDiff(project.path), gitDiff(project.path, true)]);
      setDiff(nextDiff);
      setStagedDiff(nextStagedDiff);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível consultar o Git.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, [project?.id]);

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
    <div className="git-toolbar"><span className="branch-chip">{status?.branch ?? 'carregando'}</span><button className="icon-button" onClick={() => void refresh()} title="Atualizar"><RefreshCw size={14} className={loading ? 'spin' : ''} /></button></div>
    {error && <p className="form-error git-error">{error}</p>}
    <div className="git-changes">{status?.changes.length ? status.changes.map((change) => {
      const staged = change.indexStatus !== ' ' && change.indexStatus !== '?';
      return <div className="git-change" key={`${change.indexStatus}${change.worktreeStatus}${change.path}`}><span className="git-status-code">{change.indexStatus}{change.worktreeStatus}</span><span className="git-change-path">{change.path}</span><button className="icon-button git-stage-button" onClick={() => void openDiff(change.path)} title="Abrir diff" disabled={loading}><FileDiff size={13} /></button><button className="icon-button git-stage-button" onClick={() => void toggleStage(change.path, staged)} title={staged ? 'Remover do stage' : 'Adicionar ao stage'} disabled={loading}>{staged ? <Minus size={13} /> : <Check size={13} />}</button></div>;
    }) : <p className="empty-panel">Working tree limpo.</p>}</div>
    <div className="git-diffes">{stagedDiff && <div className="git-diff-block"><span className="eyebrow">STAGED</span><pre className="git-diff">{stagedDiff}</pre></div>}{diff && <div className="git-diff-block"><span className="eyebrow">NÃO STAGED</span><pre className="git-diff">{diff}</pre></div>}</div>
    <form className="git-commit-form" onSubmit={commit}><input value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Mensagem do commit (apenas staged)" /><button className="primary-button" disabled={loading || !message.trim()}><GitCommitHorizontal size={14} />Commit</button></form>
  </section>;
}
