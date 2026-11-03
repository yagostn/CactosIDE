import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AlertTriangle, Ban, Check, CheckCircle2, GitMerge, Loader2, Play, Plus, RotateCcw, Search, Send, Trash2, UserCheck } from 'lucide-react';
import {
  EVENT_LABEL, PRIORITY_LABEL, STATUS_LABEL, STATUS_ORDER, dependencyLayers, orch, progress, statusTone, taskActions, useOrchestrator,
  type OrchAgent, type OrchEvent, type OrchTask, type Priority, type Sandbox,
} from '../../lib/orchestrator';
import { agentDisplayName } from '../../lib/agent-meta';
import { isTauriRuntime } from '../../lib/runtime';
import { askChoice, askConfirm } from '../shared/dialogs';
import { Button } from '../ui/Button';
import { Badge, SegmentedControl } from '../ui/Controls';
import { Input, Select, Textarea } from '../ui/Inputs';
import { useExecFocus } from '../../stores/exec-focus-store';
import { openExecInChat, openExecLog } from '../../lib/exec-nav';

type View = 'list' | 'kanban' | 'deps';
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const usable = (agents: OrchAgent[]) => agents.filter((agent) => agent.installed && agent.orchestrable);

type Props = { projectPath: string | null; unavailableReason?: string | null };

/** Gerenciador de tarefas multiagente: lista, Kanban e dependências, com detalhe, critérios e histórico real. */
export function TasksPanel({ projectPath, unavailableReason = null }: Props) {
  const enabled = Boolean(projectPath) && isTauriRuntime && !unavailableReason;
  const { snapshot, agents, error, loading, act } = useOrchestrator(enabled ? projectPath : null);
  const [view, setView] = useState<View>('list');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const focusedExec = useExecFocus((state) => state.taskId);
  useEffect(() => { if (focusedExec) setSelectedId(focusedExec); }, [focusedExec]);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState('');
  const tasks = snapshot?.tasks ?? [];
  const shown = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return term ? tasks.filter((task) => `${task.title} ${task.assignee ?? ''} ${STATUS_LABEL[task.status]}`.toLowerCase().includes(term)) : tasks;
  }, [tasks, filter]);
  const selected = tasks.find((task) => task.id === selectedId) ?? null;
  const stats = progress(tasks);

  if (unavailableReason) return <div className="orch-panel"><p className="ag-muted" role="status">{unavailableReason}</p></div>;
  if (!projectPath) return <div className="orch-panel"><p className="ag-muted" role="status">Abra um projeto para orquestrar tarefas.</p></div>;
  if (!isTauriRuntime) return <div className="orch-panel"><p className="ag-muted" role="status">A orquestração exige a janela desktop do Cactos IDE.</p></div>;

  return (
    <div className="orch-panel">
      <div className="orch-head">
        <div className="orch-progress" role="progressbar" aria-label="Progresso das tarefas" aria-valuemin={0} aria-valuemax={100} aria-valuenow={stats.percent}>
          <span style={{ width: `${stats.percent}%` }} />
        </div>
        <span className="ag-muted orch-progress-text">{stats.done}/{stats.total} concluídas · {stats.running} em execução{stats.failed ? ` · ${stats.failed} com falha` : ''}</span>
      </div>
      <div className="orch-toolbar">
        <SegmentedControl<View> label="Visão" value={view} onChange={setView} options={[{ id: 'list', label: 'Lista' }, { id: 'kanban', label: 'Kanban' }, { id: 'deps', label: 'Dependências' }]} />
        <label className="orch-search"><Search size={12} aria-hidden /><input aria-label="Filtrar tarefas" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filtrar…" /></label>
        <Button type="button" variant="primary" onClick={() => setCreating((open) => !open)} aria-expanded={creating}><Plus size={12} aria-hidden /> Nova tarefa</Button>
      </div>
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {creating && <TaskForm tasks={tasks} agents={agents} onCancel={() => setCreating(false)} onSubmit={async (input) => { const created = await act(() => orch.create(projectPath, input)); if (created) { setCreating(false); setSelectedId(created.id); } }} />}
      {loading && !snapshot && <p className="ag-muted"><Loader2 size={12} className="fr-spin" aria-hidden /> Carregando…</p>}
      {snapshot && tasks.length === 0 && !creating && <p className="ag-muted">Nenhuma tarefa. Crie uma ou peça ao Supervisor para propor um plano.</p>}
      {view === 'list' && <ul className="orch-list" aria-label="Tarefas">{shown.map((task) => <TaskRow key={task.id} task={task} tasks={tasks} active={task.id === selectedId} onSelect={() => setSelectedId(task.id === selectedId ? null : task.id)} />)}</ul>}
      {view === 'kanban' && (
        <div className="orch-kanban" role="group" aria-label="Quadro Kanban">
          {STATUS_ORDER.map((status) => {
            const column = shown.filter((task) => task.status === status);
            return (
              <section key={status} className="orch-column" aria-label={STATUS_LABEL[status]} data-status={status}>
                <h4>{STATUS_LABEL[status]} <span className="ag-muted">{column.length}</span></h4>
                {column.map((task) => <button key={task.id} type="button" className="orch-card" data-active={task.id === selectedId || undefined} onClick={() => setSelectedId(task.id === selectedId ? null : task.id)}><strong>{task.title}</strong><span className="ag-muted">{task.assignee ? agentDisplayName(task.assignee) : 'sem responsável'}</span></button>)}
              </section>
            );
          })}
        </div>
      )}
      {view === 'deps' && <DependencyView tasks={shown} selectedId={selectedId} onSelect={(id) => setSelectedId(id === selectedId ? null : id)} />}
      {selected && <TaskDetail key={selected.id} task={selected} tasks={tasks} agents={agents} act={act} onClose={() => setSelectedId(null)} />}
    </div>
  );
}

function TaskRow({ task, tasks, active, onSelect }: { task: OrchTask; tasks: OrchTask[]; active: boolean; onSelect: () => void }) {
  const deps = task.dependsOn.map((id) => tasks.find((t) => t.id === id)?.title).filter(Boolean);
  return (
    <li>
      <button type="button" className="orch-row" data-active={active || undefined} aria-expanded={active} onClick={onSelect}>
        <span className="orch-row-main"><strong title={task.title}>{task.title}</strong>{deps.length > 0 && <span className="ag-muted">depende de {deps.join(', ')}</span>}</span>
        {task.kind === 'review' && <Badge>revisão</Badge>}
        <Badge tone={statusTone(task.status)}>{STATUS_LABEL[task.status]}</Badge>
        <span className="ag-muted orch-row-agent">{task.assignee ? agentDisplayName(task.assignee) : 'sem responsável'}</span>
      </button>
    </li>
  );
}

function DependencyView({ tasks, selectedId, onSelect }: { tasks: OrchTask[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const layers = useMemo(() => dependencyLayers(tasks), [tasks]);
  if (tasks.length === 0) return <p className="ag-muted">Nada a mostrar.</p>;
  const title = (id: string) => tasks.find((t) => t.id === id)?.title ?? '(fora do filtro)';
  return (
    <ol className="orch-deps" aria-label="Dependências entre tarefas">
      {layers.map((layer, index) => (
        <li key={index} className="orch-layer">
          <span className="ag-muted orch-layer-label">{index === 0 ? 'Podem começar' : `Etapa ${index + 1}`}</span>
          <div className="orch-layer-items">
            {layer.map((task) => (
              <button key={task.id} type="button" className="orch-card" data-status={task.status} data-active={task.id === selectedId || undefined} onClick={() => onSelect(task.id)}>
                <strong>{task.title}</strong>
                <Badge tone={statusTone(task.status)}>{STATUS_LABEL[task.status]}</Badge>
                {(task.dependsOn.length > 0 || task.reviewOf) && <span className="ag-muted">← {[...task.dependsOn, ...(task.reviewOf ? [task.reviewOf] : [])].map(title).join(', ')}</span>}
              </button>
            ))}
          </div>
        </li>
      ))}
    </ol>
  );
}

// ───────────── criação ─────────────

type FormProps = { tasks: OrchTask[]; agents: OrchAgent[]; onCancel: () => void; onSubmit: (input: Parameters<typeof orch.create>[1]) => Promise<void> };

function TaskForm({ tasks, agents, onCancel, onSubmit }: FormProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignee, setAssignee] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [sandbox, setSandbox] = useState<Sandbox>('read-only');
  const [isolation, setIsolation] = useState<'none' | 'worktree'>('none');
  const [files, setFiles] = useState('');
  const [criteria, setCriteria] = useState('');
  const [deps, setDeps] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const chosen = agents.find((agent) => agent.id === assignee);
  const readOnlyOnly = chosen && !chosen.capabilities.write;

  const submit = async () => {
    setBusy(true);
    try {
      await onSubmit({
        title, description, assignee: assignee || null, priority, sandbox: readOnlyOnly ? 'read-only' : sandbox, isolation, dependsOn: deps,
        files: files.split(/[\n,]/).map((f) => f.trim()).filter(Boolean),
        // "texto :: comando" — comando opcional, verificado só quando você pedir
        criteria: criteria.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => { const [text, command] = line.split('::').map((part) => part.trim()); return { text, command: command || null }; }),
      });
    } finally { setBusy(false); }
  };

  return (
    <form className="orch-form" aria-label="Nova tarefa" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Input aria-label="Título da tarefa" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Título" maxLength={160} required />
      <Textarea aria-label="Descrição da tarefa" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="O que precisa ser feito (contexto, restrições)" rows={3} />
      <div className="orch-form-grid">
        <label>Responsável<Select aria-label="Responsável" value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="">Definir depois</option>{usable(agents).map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</Select></label>
        <label>Prioridade<Select aria-label="Prioridade" value={priority} onChange={(event) => setPriority(event.target.value as Priority)}>{(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</Select></label>
        <label>Acesso<Select aria-label="Acesso" value={readOnlyOnly ? 'read-only' : sandbox} disabled={Boolean(readOnlyOnly)} onChange={(event) => setSandbox(event.target.value as Sandbox)}><option value="read-only">Somente leitura</option><option value="workspace-write">Pode escrever no projeto (pede aprovação)</option></Select></label>
        <label>Isolamento<Select aria-label="Isolamento" value={isolation} onChange={(event) => setIsolation(event.target.value as 'none' | 'worktree')}><option value="none">Mesma pasta do projeto</option><option value="worktree">Worktree Git isolado</option></Select></label>
      </div>
      {readOnlyOnly && <p className="ag-muted">{chosen.name} roda só em somente leitura nesta versão.</p>}
      <Input aria-label="Arquivos que a tarefa vai alterar" value={files} onChange={(event) => setFiles(event.target.value)} placeholder="Arquivos/pastas (separados por vírgula) — evita que duas tarefas editem o mesmo lugar" />
      <Textarea aria-label="Critérios de aceite" value={criteria} onChange={(event) => setCriteria(event.target.value)} rows={2} placeholder={'Um critério por linha. Opcional: "texto :: comando" (ex.: Testes passam :: npm test). Sem critério, vale a sua aprovação manual.'} />
      {tasks.length > 0 && (
        <fieldset className="orch-deps-pick"><legend>Depende de</legend>
          {tasks.map((task) => <label key={task.id}><input type="checkbox" checked={deps.includes(task.id)} onChange={(event) => setDeps((current) => (event.target.checked ? [...current, task.id] : current.filter((id) => id !== task.id)))} /> {task.title}</label>)}
        </fieldset>
      )}
      <div className="orch-actions"><Button type="submit" variant="primary" disabled={busy || !title.trim()}>{busy ? <Loader2 size={12} className="fr-spin" aria-hidden /> : <Plus size={12} aria-hidden />} Criar tarefa</Button><Button type="button" onClick={onCancel}>Cancelar</Button></div>
    </form>
  );
}

// ───────────── detalhe ─────────────

type DetailProps = { task: OrchTask; tasks: OrchTask[]; agents: OrchAgent[]; act: <T>(job: () => Promise<T>) => Promise<T | undefined>; onClose: () => void };

function TaskDetail({ task, tasks, agents, act, onClose }: DetailProps) {
  const [events, setEvents] = useState<OrchEvent[]>([]);
  const [message, setMessage] = useState('');
  const actions = taskActions(task);
  const worker = usable(agents);
  const running = task.status === 'running';

  useEffect(() => { void orch.taskEvents(task.id).then(setEvents).catch(() => setEvents([])); }, [task.id, task.updatedAt, task.status]);

  const startAnyway = async () => {
    const accepted = await askConfirm({ title: 'Iniciar mesmo com risco de conflito?', description: 'Outra tarefa em execução reivindicou os mesmos arquivos nesta pasta. Os dois agentes podem sobrescrever o trabalho um do outro. Prefira o worktree isolado.', confirmLabel: 'Iniciar mesmo assim', destructive: true });
    if (accepted) await act(() => orch.start(task.id, { forceOverlap: true }));
  };
  const approveAndStart = async () => {
    if (!task.approvalId) return;
    const accepted = await askConfirm({ title: 'Permitir que o agente escreva no projeto?', description: `${task.assignee ? agentDisplayName(task.assignee) : 'O agente'} poderá criar e alterar arquivos no diretório de trabalho desta tarefa. Um checkpoint é criado antes.`, confirmLabel: 'Aprovar e iniciar' });
    if (!accepted) return;
    await act(async () => {
      await invoke('resolve_approval', { approvalId: task.approvalId, decision: 'approved' });
      return orch.start(task.id, { approvalId: task.approvalId });
    });
  };
  const cancel = async () => {
    const accepted = await askConfirm({ title: running ? 'Cancelar a execução?' : 'Cancelar a tarefa?', description: running ? 'O processo do agente será encerrado. O que ele já gravou em disco permanece (use o checkpoint para voltar).' : undefined, confirmLabel: 'Cancelar tarefa', destructive: true });
    if (accepted) await act(() => orch.cancel(task.id));
  };
  const reassign = async (agentId: string) => { await act(() => orch.assign(task.id, agentId || null)); };
  const review = async () => {
    const reviewer = await askChoice({ title: 'Quem revisa esta tarefa?', description: 'Você escolhe o agente. A revisão roda em somente leitura.', options: worker.map((agent) => ({ id: agent.id, label: agent.name, description: agent.id === task.assignee ? 'mesmo agente que executou (revisão menos independente)' : undefined })) });
    if (reviewer) await act(() => orch.review(task.id, reviewer));
  };
  const integrate = async () => {
    const accepted = await askConfirm({ title: 'Integrar a branch da tarefa?', description: `Faz o merge de ${task.branch} na branch atual. Só segue se não houver conflitos e o projeto estiver sem mudanças pendentes; um checkpoint é criado antes.`, confirmLabel: 'Integrar' });
    if (accepted) await act(() => orch.integrate(task.id));
  };
  const removeWorktree = async () => {
    const accepted = await askConfirm({ title: 'Remover o worktree isolado?', description: `Apaga a pasta ${task.worktreePath} e, se você quiser, a branch ${task.branch}. Integre antes se quiser manter o trabalho.`, confirmLabel: 'Remover worktree', destructive: true });
    if (accepted) await act(() => orch.removeWorktree(task.id, true));
  };
  const remove = async () => {
    const accepted = await askConfirm({ title: `Excluir “${task.title}”?`, confirmLabel: 'Excluir', destructive: true });
    if (accepted) { await act(() => orch.remove(task.id)); onClose(); }
  };
  const complete = async () => { await act(() => orch.complete(task.id)); };
  const send = async () => { const sent = await act(async () => { await orch.message(task.id, message); return true; }); if (sent) setMessage(''); };
  const dependents = tasks.filter((t) => t.dependsOn.includes(task.id)).map((t) => t.title);

  return (
    <section className="orch-detail" aria-label={`Detalhes de ${task.title}`}>
      <header><h3>{task.title}</h3><Badge tone={statusTone(task.status)}>{STATUS_LABEL[task.status]}</Badge><Badge>{PRIORITY_LABEL[task.priority]}</Badge>{task.isolation === 'worktree' && <Badge>worktree</Badge>}{task.sandbox === 'workspace-write' && <Badge tone="warning">escreve no projeto</Badge>}<button type="button" className="orch-close" onClick={onClose} aria-label="Fechar detalhes">×</button></header>
      {task.description && <p className="orch-desc">{task.description}</p>}
      <dl className="orch-facts">
        <dt>Responsável</dt>
        <dd>{running ? (task.assignee ? agentDisplayName(task.assignee) : '—') : (
          <Select aria-label="Reatribuir responsável" value={task.assignee ?? ''} onChange={(event) => void reassign(event.target.value)} disabled={task.status === 'done'}><option value="">Nenhum</option>{task.assignee && !worker.some((a) => a.id === task.assignee) && <option value={task.assignee}>{agentDisplayName(task.assignee)}</option>}{worker.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</Select>
        )}</dd>
        <dt>Tentativas</dt><dd>{task.attempts}</dd>
        <dt>Iniciada</dt><dd>{when(task.startedAt)}</dd>
        <dt>Encerrada</dt><dd>{when(task.endedAt)}</dd>
        {task.files.length > 0 && <><dt>Arquivos reivindicados</dt><dd><code>{task.files.join(', ')}</code></dd></>}
        {task.branch && <><dt>Branch</dt><dd><code>{task.branch}</code></dd></>}
        {dependents.length > 0 && <><dt>Libera</dt><dd>{dependents.join(', ')}</dd></>}
      </dl>
      {task.status === 'blocked' && task.blockedReason && <p className="orch-alert" role="status"><AlertTriangle size={13} aria-hidden /> {task.blockedReason}</p>}
      {task.error && <p className="orch-alert" role="alert"><AlertTriangle size={13} aria-hidden /> {task.error}</p>}
      {task.conflicts.length > 0 && <p className="orch-alert" role="alert"><AlertTriangle size={13} aria-hidden /> Conflitos de merge em: {task.conflicts.join(', ')}</p>}
      {task.result && <div className="orch-result"><strong>Texto final do agente <span className="ag-muted">(informado pelo agente, não verificado)</span></strong><pre>{task.result}</pre></div>}
      {task.changedFiles.length > 0 && <div><strong>Arquivos alterados</strong> <span className="ag-muted">(detectados pela Cactos)</span><ul className="orch-files">{task.changedFiles.map((file) => <li key={file}><code>{file}</code></li>)}</ul></div>}

      <div>
        <strong>Critérios de aceite</strong>
        <ul className="orch-criteria" aria-label="Critérios de aceite">
          {task.criteria.map((criterion) => (
            <li key={criterion.id} data-state={criterion.state}>
              <span className="orch-crit-text">{criterion.state === 'met' ? <CheckCircle2 size={13} aria-hidden /> : criterion.state === 'failed' ? <Ban size={13} aria-hidden /> : <span className="orch-dot" aria-hidden />} {criterion.text}{criterion.command && <code> {criterion.command}</code>}</span>
              <Badge tone={criterion.state === 'met' ? 'success' : criterion.state === 'failed' ? 'danger' : 'neutral'}>{criterion.state === 'met' ? 'atendido' : criterion.state === 'failed' ? 'falhou' : 'aberto'}</Badge>
              {criterion.kind === 'command' ? <Button type="button" size="sm" onClick={() => void act(() => orch.verify(task.id, criterion.id))} disabled={running}><Play size={11} aria-hidden /> Executar verificação</Button>
                : <Button type="button" size="sm" onClick={() => void act(() => orch.approveCriterion(task.id, criterion.id, criterion.state !== 'met'))} disabled={running}><Check size={11} aria-hidden /> {criterion.state === 'met' ? 'Reabrir' : 'Aprovar'}</Button>}
              {criterion.evidence && <small className="ag-muted">Evidência ({criterion.evidence.by === 'user' ? 'sua aprovação' : 'execução da Cactos'}, {when(criterion.evidence.at)}): {criterion.evidence.detail}</small>}
            </li>
          ))}
        </ul>
      </div>

      <div className="orch-actions">
        {task.sessionId && <Button type="button" onClick={() => openExecInChat(task)}>Abrir conversa</Button>}
        {task.sessionId && <Button type="button" onClick={() => openExecLog(task)}>Logs no Terminal</Button>}
        {task.status === 'blocked' && task.approvalId && <Button type="button" variant="primary" onClick={() => void approveAndStart()}><UserCheck size={12} aria-hidden /> Aprovar escrita e iniciar</Button>}
        {actions.start && !(task.status === 'blocked' && task.approvalId) && <Button type="button" variant="primary" onClick={() => void act(() => orch.start(task.id))}><Play size={12} aria-hidden /> {task.status === 'failed' || task.status === 'review' ? 'Retomar' : 'Iniciar'}</Button>}
        {actions.start && task.isolation === 'none' && <Button type="button" onClick={() => void startAnyway()} title="Ignora a checagem de arquivos em comum com tarefas em execução">Iniciar mesmo com risco</Button>}
        {actions.cancel && <Button type="button" onClick={() => void cancel()}><Ban size={12} aria-hidden /> {running ? 'Cancelar execução' : 'Cancelar'}</Button>}
        {actions.replan && <Button type="button" onClick={() => void act(() => orch.replan(task.id))}><RotateCcw size={12} aria-hidden /> Replanejar</Button>}
        {actions.complete && <Button type="button" variant="primary" onClick={() => void complete()}><CheckCircle2 size={12} aria-hidden /> Concluir</Button>}
        {actions.review && <Button type="button" onClick={() => void review()}><UserCheck size={12} aria-hidden /> Pedir revisão…</Button>}
        {actions.integrate && <Button type="button" onClick={() => void integrate()}><GitMerge size={12} aria-hidden /> Integrar branch…</Button>}
        {task.worktreePath && !running && <Button type="button" onClick={() => void removeWorktree()}>Remover worktree…</Button>}
        {actions.delete && <Button type="button" variant="danger" onClick={() => void remove()} aria-label="Excluir tarefa"><Trash2 size={12} aria-hidden /></Button>}
      </div>
      {task.status !== 'running' && <p className="ag-muted">Pausar não é suportado pelas CLIs de agente: cancele e retome (a sessão é retomada quando o agente permite).</p>}

      <form className="orch-message" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <Input aria-label="Mensagem para a tarefa" value={message} onChange={(event) => setMessage(event.target.value)} placeholder={running ? 'Mensagem entregue na próxima retomada desta tarefa' : 'Mensagem entregue quando a tarefa iniciar'} maxLength={2000} />
        <Button type="submit" disabled={!message.trim()} aria-label="Enviar mensagem"><Send size={12} aria-hidden /></Button>
      </form>

      <div>
        <strong>Histórico</strong> <span className="ag-muted">(eventos reais)</span>
        <ol className="orch-events" aria-label="Histórico da tarefa">
          {events.map((event) => <li key={event.id}><time className="ag-muted">{when(event.createdAt)}</time> <Badge>{EVENT_LABEL[event.kind] ?? event.kind}</Badge> <span>{event.message}</span> <span className="ag-muted">· {event.actor}</span></li>)}
          {events.length === 0 && <li className="ag-muted">Sem eventos.</li>}
        </ol>
      </div>
    </section>
  );
}

