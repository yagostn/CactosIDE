import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, FileCode2, Loader2, MessagesSquare, RotateCcw, ShieldCheck } from 'lucide-react';
import type { AgentSessionRecord, Project } from '@cactos-ide/shared-types';
import { gitStage, listAgentHistory, runtimeErrorMessage } from '../../lib/runtime';
import { gitDiscard } from '../../lib/workspace-tools';
import { selectRepo, useRepoStatus } from '../../stores/repo-status-store';
import { askConfirm } from '../shared/dialogs';
import { EmptyState } from '../shared/EmptyState';
import { Button } from '../ui/Button';

type Review = { session: AgentSessionRecord; prompt: string; response: string };
const compact = (text: string, max = 260) => text.replace(/\s+/g, ' ').trim().slice(0, max) + (text.trim().length > max ? '…' : '');

/** Histórico resumido das conversas e revisão das alterações Git ainda pendentes no projeto. */
export function AgentReviewPanel({ project, sessions, active }: { project: Project | null; sessions: AgentSessionRecord[]; active: boolean }) {
  const repo = useRepoStatus(selectRepo(project?.id ?? null));
  const refreshRepo = useRepoStatus((state) => state.refresh);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!project) { setReviews([]); return; }
    setError(null);
    const settled = await Promise.allSettled(sessions.slice(0, 30).map(async (session) => {
      const history = await listAgentHistory(project.path, session.id);
      const meaningful = history.filter((item) => item.content?.trim());
      const prompt = meaningful.find((item) => item.role === 'user')?.content ?? session.preview ?? 'Solicitação sem texto disponível';
      const response = [...meaningful].reverse().find((item) => item.role === 'agent' || item.role === 'assistant')?.content ?? (session.status === 'running' ? 'O agente ainda está trabalhando.' : 'Sem resposta textual registrada.');
      return { session, prompt, response };
    }));
    setReviews(settled.flatMap((item) => item.status === 'fulfilled' ? [item.value] : []).sort((a, b) => b.session.createdAt.localeCompare(a.session.createdAt)));
    await refreshRepo(project);
  }, [project, sessions, refreshRepo]);

  useEffect(() => { if (active) void load(); }, [active, load]);
  // Alterações já no stage foram aceitas. A revisão mostra apenas o que ainda
  // está no diretório de trabalho ou não é rastreado pelo Git.
  const files = (repo.status?.changes ?? []).filter((file) => file.worktreeStatus !== ' ' || file.indexStatus === '?');
  const act = async (operation: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await operation(); await refreshRepo(project!); }
    catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível atualizar as alterações.')); }
    finally { setBusy(false); }
  };
  const acceptAll = () => void act(async () => { for (const file of files) await gitStage(project!.path, file.path); });
  const rejectAll = async () => {
    if (!await askConfirm({ title: 'Recusar todas as alterações?', description: `As alterações pendentes de ${files.length} arquivo(s) serão removidas. Arquivos novos também serão apagados do disco.`, confirmLabel: 'Recusar tudo', destructive: true })) return;
    void act(async () => { for (const file of files) await gitDiscard(project!.path, file.path, file.indexStatus === '?' || file.worktreeStatus === '?'); });
  };
  if (!project) return <EmptyState title="Selecione um projeto" description="A revisão mostra as solicitações e alterações do projeto aberto." />;
  return <section className="agent-review-panel">
    <header className="agent-review-header"><div className="agent-review-title"><span className="agent-review-title-icon"><ShieldCheck size={16} /></span><div><strong>Revisão de agentes</strong><span>Perguntas, respostas e alterações do projeto</span></div></div><Button size="sm" onClick={() => void load()} disabled={busy}>{busy ? 'Atualizando…' : 'Atualizar'}</Button></header>
    {error && <p className="agent-review-error" role="alert">{error}</p>}
    <section className="agent-review-changes" data-empty={files.length === 0 || undefined}><div className="agent-review-changes-title"><span className="agent-review-change-icon"><FileCode2 size={15} /></span><strong>Alterações pendentes</strong><span className="agent-review-count">{files.length}</span></div>{files.length ? <ul>{files.map((file) => <li key={file.path}><code title={file.path}>{file.path}</code><small>{file.indexStatus}{file.worktreeStatus}</small></li>)}</ul> : <p>Nenhuma alteração pendente no Git.</p>}<footer><Button size="sm" variant="danger" icon={<RotateCcw size={12} />} disabled={busy || files.length === 0} onClick={() => void rejectAll()}>Recusar tudo</Button><Button size="sm" variant="primary" icon={<Check size={12} />} disabled={busy || files.length === 0} onClick={acceptAll}>Aceitar tudo</Button></footer></section>
    <div className="agent-review-list">{reviews.length === 0 && !repo.loading ? <EmptyState icon={<MessagesSquare size={17} />} title="Nenhuma conversa para revisar" description="Quando um agente registrar uma pergunta ou resposta, ela aparecerá aqui." /> : reviews.map(({ session, prompt, response }) => <article key={session.id}><button type="button" onClick={() => setOpen(open === session.id ? null : session.id)} aria-expanded={open === session.id}><span>{open === session.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span><div><strong>{compact(prompt, 90)}</strong><small>{session.agentId} · {session.status}</small></div></button>{open === session.id && <div className="agent-review-detail"><h4>Pergunta</h4><p>{compact(prompt, 900)}</p><h4>Resposta do agente</h4><p>{compact(response, 1200)}</p></div>}</article>)}</div>
    {busy && <div className="agent-review-busy"><Loader2 size={14} /> Atualizando alterações…</div>}
  </section>;
}
