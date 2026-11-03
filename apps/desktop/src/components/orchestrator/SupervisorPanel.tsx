import { useEffect, useMemo, useState } from 'react';
import { Bot, ClipboardCopy, Loader2, Plus, Sparkles, Trash2, Users } from 'lucide-react';
import {
  EVENT_LABEL, orch, progress, useOrchestrator,
  type OrchAgent, type OrchSettings, type PlanRecord, type PlanTask, type PlanTaskCommit, type Team,
} from '../../lib/orchestrator';
import { agentDisplayName } from '../../lib/agent-meta';
import { isTauriRuntime } from '../../lib/runtime';
import { askConfirm } from '../shared/dialogs';
import { Button } from '../ui/Button';
import { FlowBuilder } from './FlowBuilder';
import { WorkspaceSettings } from './WorkspaceSettings';
import { NOTIFICATION_LABELS, notifications, type NotificationPref } from '../../lib/tenancy';
import { useTenancyStore } from '../../stores/tenancy-store';
import { Badge, SegmentedControl, Switch } from '../ui/Controls';
import { Input, Select, Textarea } from '../ui/Inputs';

type Tab = 'plan' | 'flows' | 'agents' | 'teams' | 'options' | 'activity' | 'report';
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const usable = (agents: OrchAgent[]) => agents.filter((agent) => agent.installed && agent.orchestrable);

type Props = { projectPath: string | null; unavailableReason?: string | null };

/** Supervisor: transforma um objetivo em plano revisável, mostra os agentes, equipes, limites, atividade e o relatório. */
export function SupervisorPanel({ projectPath, unavailableReason = null }: Props) {
  const enabled = Boolean(projectPath) && isTauriRuntime && !unavailableReason;
  const { snapshot, agents, error, act } = useOrchestrator(enabled ? projectPath : null);
  const [tab, setTab] = useState<Tab>('plan');

  if (unavailableReason) return <div className="orch-panel"><p className="ag-muted" role="status">{unavailableReason}</p></div>;
  if (!projectPath) return <div className="orch-panel"><p className="ag-muted" role="status">Abra um projeto para usar o Supervisor.</p></div>;
  if (!isTauriRuntime) return <div className="orch-panel"><p className="ag-muted" role="status">A orquestração exige a janela desktop do Cactos IDE.</p></div>;

  const stats = progress(snapshot?.tasks ?? []);
  return (
    <div className="orch-panel">
      <div className="orch-head">
        <div className="orch-progress" role="progressbar" aria-label="Progresso geral" aria-valuemin={0} aria-valuemax={100} aria-valuenow={stats.percent}><span style={{ width: `${stats.percent}%` }} /></div>
        <span className="ag-muted orch-progress-text">{stats.done}/{stats.total} concluídas · {stats.running} em execução{stats.failed ? ` · ${stats.failed} com falha` : ''}</span>
      </div>
      <SegmentedControl<Tab> label="Seção do supervisor" value={tab} onChange={setTab} wide options={[{ id: 'plan', label: 'Plano' }, { id: 'flows', label: 'Fluxos' }, { id: 'agents', label: 'Agentes' }, { id: 'teams', label: 'Equipes' }, { id: 'options', label: 'Opções' }, { id: 'activity', label: 'Atividade' }, { id: 'report', label: 'Relatório' }]} />
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {!snapshot && <p className="ag-muted"><Loader2 size={12} className="fr-spin" aria-hidden /> Carregando…</p>}
      {snapshot && tab === 'plan' && <PlanSection projectPath={projectPath} agents={agents} plans={snapshot.plans} teams={snapshot.teams} act={act} />}
      {snapshot && tab === 'flows' && <FlowBuilder projectPath={projectPath} agents={agents} />}
      {snapshot && tab === 'agents' && <AgentsSection agents={agents} snapshot={snapshot} />}
      {snapshot && tab === 'teams' && <TeamsSection agents={agents} teams={snapshot.teams} act={act} />}
      {snapshot && tab === 'options' && <OptionsSection projectPath={projectPath} settings={snapshot.settings} act={act} agents={agents} />}
      {snapshot && tab === 'activity' && (
        <ol className="orch-events" aria-label="Atividade do projeto">
          {snapshot.events.map((event) => <li key={event.id}><time className="ag-muted">{when(event.createdAt)}</time> <Badge>{EVENT_LABEL[event.kind] ?? event.kind}</Badge> <span>{event.message}</span> <span className="ag-muted">· {event.actor}</span></li>)}
          {snapshot.events.length === 0 && <li className="ag-muted">Nenhum evento ainda.</li>}
        </ol>
      )}
      {snapshot && tab === 'report' && <ReportSection projectPath={projectPath} version={snapshot.tasks.map((t) => `${t.id}${t.status}${t.updatedAt}`).join('|')} />}
    </div>
  );
}

type Act = <T>(job: () => Promise<T>) => Promise<T | undefined>;

// ───────────── plano ─────────────

function PlanSection({ projectPath, agents, plans, teams, act }: { projectPath: string; agents: OrchAgent[]; plans: PlanRecord[]; teams: Team[]; act: Act }) {
  const planners = usable(agents);
  const [goal, setGoal] = useState('');
  const [planner, setPlanner] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!planner && planners[0]) setPlanner(planners[0].id); }, [planners, planner]);
  const open = plans.filter((plan) => plan.status !== 'accepted' && plan.status !== 'discarded');

  const request = async () => {
    setBusy(true);
    try { const plan = await act(() => orch.startPlan(projectPath, goal, planner)); if (plan) setGoal(''); } finally { setBusy(false); }
  };

  return (
    <div className="orch-section">
      <form className="orch-form" aria-label="Pedir um plano" onSubmit={(event) => { event.preventDefault(); void request(); }}>
        <Textarea aria-label="Objetivo" value={goal} onChange={(event) => setGoal(event.target.value)} rows={3} placeholder="Descreva o objetivo. O agente escolhido só LÊ o projeto e propõe tarefas; nada executa até você revisar e aceitar." />
        <div className="orch-form-grid">
          <label>Quem planeja<Select aria-label="Agente planejador" value={planner} onChange={(event) => setPlanner(event.target.value)}>{planners.length === 0 && <option value="">Nenhum agente disponível</option>}{planners.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</Select></label>
          <Button type="submit" variant="primary" disabled={busy || !goal.trim() || !planner}>{busy ? <Loader2 size={12} className="fr-spin" aria-hidden /> : <Sparkles size={12} aria-hidden />} Pedir plano</Button>
        </div>
      </form>
      {open.length === 0 && <p className="ag-muted">Nenhum plano em andamento. Você também pode criar tarefas manualmente no Gerenciador de tarefas.</p>}
      {open.map((plan) => <PlanCard key={plan.id} plan={plan} agents={planners} teams={teams} act={act} />)}
    </div>
  );
}

type Row = PlanTask & { assignee: string; isolation: 'none' | 'worktree'; keep: boolean };

function PlanCard({ plan, agents, teams, act }: { plan: PlanRecord; agents: OrchAgent[]; teams: Team[]; act: Act }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { setRows((plan.draft?.tasks ?? []).map((task) => ({ ...task, assignee: '', isolation: 'none' as const, keep: true }))); }, [plan.id, plan.draft]);
  const patch = (key: string, change: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const [team, setTeam] = useState('');

  // Responsabilidade da equipe escolhida = dica; a decisão final do responsável continua sua.
  const applyTeam = (teamId: string) => {
    setTeam(teamId);
    const chosen = teams.find((t) => t.id === teamId);
    if (!chosen) return;
    setRows((current) => current.map((row) => {
      const text = `${row.title} ${row.description} ${row.roleHint ?? ''}`.toLowerCase();
      const member = chosen.members.find((m) => m.role && text.includes(m.role.toLowerCase().split(' ')[0] ?? '') && agents.some((a) => a.id === m.agentId));
      return member ? { ...row, assignee: member.agentId } : row;
    }));
  };

  const accept = async () => {
    const kept = rows.filter((row) => row.keep);
    const keys = new Set(kept.map((row) => row.key));
    const tasks: PlanTaskCommit[] = kept.map((row) => ({ key: row.key, title: row.title, description: row.description, dependsOn: row.dependsOn.filter((d) => keys.has(d)), files: row.files, criteria: row.criteria, priority: row.priority, sandbox: row.sandbox, isolation: row.isolation, assignee: row.assignee || null }));
    if (tasks.some((task) => task.sandbox === 'workspace-write')) {
      const ok = await askConfirm({ title: 'Há tarefas que escrevem no projeto', description: 'Elas só começam quando você iniciar (ou o despacho automático estiver ligado) e cada uma ainda pede aprovação de escrita.', confirmLabel: 'Criar tarefas' });
      if (!ok) return;
    }
    await act(() => orch.commitPlan(plan.id, tasks));
  };

  return (
    <article className="orch-plan" aria-label={`Plano: ${plan.goal.slice(0, 40)}`}>
      <header><strong title={plan.goal}>{plan.goal.length > 80 ? `${plan.goal.slice(0, 80)}…` : plan.goal}</strong><Badge tone={plan.status === 'failed' ? 'danger' : plan.status === 'ready' ? 'success' : 'accent'}>{plan.status === 'running' ? 'planejando' : plan.status === 'ready' ? 'pronto para revisar' : 'falhou'}</Badge><span className="ag-muted">por {agentDisplayName(plan.agentId)}</span></header>
      {plan.status === 'running' && <p className="ag-muted"><Loader2 size={12} className="fr-spin" aria-hidden /> O agente está lendo o projeto e montando o plano…</p>}
      {plan.status === 'failed' && <p className="orch-alert" role="alert">{plan.error ?? 'O plano falhou.'}</p>}
      {plan.draft?.warnings.map((warning) => <p key={warning} className="orch-alert" role="status">{warning}</p>)}
      {plan.status === 'ready' && (
        <>
          {teams.length > 0 && <label className="orch-inline">Aplicar equipe<Select aria-label="Aplicar equipe" value={team} onChange={(event) => applyTeam(event.target.value)}><option value="">Escolher responsáveis manualmente</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></label>}
          <ol className="orch-draft" aria-label="Tarefas propostas">
            {rows.map((row) => (
              <li key={row.key} data-keep={row.keep}>
                <label className="orch-keep"><input type="checkbox" checked={row.keep} onChange={(event) => patch(row.key, { keep: event.target.checked })} aria-label={`Incluir ${row.title}`} /></label>
                <div className="orch-draft-body">
                  <Input aria-label={`Título de ${row.key}`} value={row.title} onChange={(event) => patch(row.key, { title: event.target.value })} />
                  <span className="ag-muted">{row.description}</span>
                  {row.dependsOn.length > 0 && <span className="ag-muted">depende de: {row.dependsOn.join(', ')}</span>}
                  {row.criteria.length > 0 && <span className="ag-muted">critérios: {row.criteria.map((c) => c.command ? `${c.text} (${c.command})` : c.text).join('; ')}</span>}
                  <div className="orch-draft-controls">
                    <Select aria-label={`Responsável de ${row.title}`} value={row.assignee} onChange={(event) => patch(row.key, { assignee: event.target.value })}><option value="">Responsável: definir depois</option>{agents.filter((a) => row.sandbox === 'read-only' || a.capabilities.write).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
                    <Select aria-label={`Isolamento de ${row.title}`} value={row.isolation} onChange={(event) => patch(row.key, { isolation: event.target.value as 'none' | 'worktree' })}><option value="none">Mesma pasta</option><option value="worktree">Worktree isolado</option></Select>
                    {row.roleHint && <Badge title="Sugestão do planejador; não fixa quem executa">{row.roleHint}</Badge>}
                    {row.sandbox === 'workspace-write' && <Badge tone="warning">escreve</Badge>}
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <div className="orch-actions">
            <Button type="button" variant="primary" onClick={() => void accept()} disabled={!rows.some((row) => row.keep && row.title.trim())}><Plus size={12} aria-hidden /> Criar {rows.filter((row) => row.keep).length} tarefa(s)</Button>
            <Button type="button" onClick={() => void act(() => orch.discardPlan(plan.id))}>Descartar plano</Button>
          </div>
        </>
      )}
      {plan.status === 'failed' && <div className="orch-actions"><Button type="button" onClick={() => void act(() => orch.discardPlan(plan.id))}>Descartar</Button></div>}
    </article>
  );
}

// ───────────── agentes ─────────────

function AgentsSection({ agents, snapshot }: { agents: OrchAgent[]; snapshot: NonNullable<ReturnType<typeof useOrchestrator>['snapshot']> }) {
  return (
    <ul className="orch-agents" aria-label="Agentes">
      {agents.map((agent) => {
        const mine = snapshot.tasks.filter((task) => task.assignee === agent.id);
        const running = mine.filter((task) => task.status === 'running');
        return (
          <li key={agent.id} className="orch-agent">
            <header><Bot size={14} aria-hidden /><strong>{agent.name}</strong>{!agent.installed ? <Badge tone="danger">não instalado</Badge> : agent.orchestrable ? <Badge tone="success">orquestrável</Badge> : <Badge tone="warning">só terminal</Badge>}{agent.version && <span className="ag-muted">{agent.version}</span>}</header>
            <p className="ag-muted">{running.length > 0 ? `Executando: ${running.map((t) => t.title).join(', ')}` : `${mine.filter((t) => ['planned', 'blocked'].includes(t.status)).length} tarefa(s) na fila · ocioso`}</p>
            <div className="orch-caps" aria-label={`Capacidades de ${agent.name}`}>
              {([['headless', 'sem terminal'], ['structuredEvents', 'eventos estruturados'], ['resume', 'retomar'], ['cancel', 'cancelar'], ['write', 'escrever'], ['mcpSession', 'MCP Hub']] as const).map(([key, label]) => <Badge key={key} tone={agent.capabilities[key] ? 'success' : 'neutral'}>{agent.capabilities[key] ? '✓' : '✗'} {label}</Badge>)}
              <Badge>imagens: {agent.capabilities.images === 'none' ? 'não' : agent.capabilities.images}</Badge>
              <Badge title="Nenhuma CLI suportada oferece pausa com preservação de contexto">pausar: indisponível</Badge>
            </div>
            {agent.notes.length > 0 && <ul className="ag-muted">{agent.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
          </li>
        );
      })}
    </ul>
  );
}

// ───────────── equipes ─────────────

function TeamsSection({ agents, teams, act }: { agents: OrchAgent[]; teams: Team[]; act: Act }) {
  const [draft, setDraft] = useState<Team | null>(null);
  const options = usable(agents);
  const save = async () => { if (draft && (await act(() => orch.saveTeam(draft))) !== undefined) setDraft(null); };
  const remove = async (team: Team) => { if (await askConfirm({ title: `Excluir a equipe “${team.name}”?`, confirmLabel: 'Excluir', destructive: true })) await act(() => orch.deleteTeam(team.id)); };

  return (
    <div className="orch-section">
      <p className="ag-muted">Equipes são conjuntos reutilizáveis de agentes com responsabilidades em texto livre. Nenhum agente tem função fixa: você decide quem faz o quê.</p>
      <ul className="orch-teams" aria-label="Equipes">
        {teams.map((team) => (
          <li key={team.id}>
            <Users size={13} aria-hidden /> <strong>{team.name}</strong> <span className="ag-muted">{team.members.map((m) => `${agentDisplayName(m.agentId)}${m.role ? ` (${m.role})` : ''}`).join(', ')}</span>
            <Button type="button" size="sm" onClick={() => setDraft(team)}>Editar</Button>
            <Button type="button" size="sm" variant="danger" onClick={() => void remove(team)} aria-label={`Excluir equipe ${team.name}`}><Trash2 size={11} aria-hidden /></Button>
          </li>
        ))}
        {teams.length === 0 && <li className="ag-muted">Nenhuma equipe salva.</li>}
      </ul>
      {!draft && <Button type="button" onClick={() => setDraft({ id: '', name: '', description: '', members: [{ agentId: options[0]?.id ?? '', role: '' }] })}><Plus size={12} aria-hidden /> Nova equipe</Button>}
      {draft && (
        <form className="orch-form" aria-label="Editar equipe" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <Input aria-label="Nome da equipe" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Nome da equipe" maxLength={80} />
          {draft.members.map((member, index) => (
            <div key={index} className="orch-member">
              <Select aria-label={`Agente ${index + 1}`} value={member.agentId} onChange={(event) => setDraft({ ...draft, members: draft.members.map((m, i) => (i === index ? { ...m, agentId: event.target.value } : m)) })}><option value="">Escolher agente</option>{options.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</Select>
              <Input aria-label={`Responsabilidade ${index + 1}`} value={member.role} onChange={(event) => setDraft({ ...draft, members: draft.members.map((m, i) => (i === index ? { ...m, role: event.target.value } : m)) })} placeholder="Responsabilidade (texto livre)" maxLength={120} />
              <Button type="button" size="sm" onClick={() => setDraft({ ...draft, members: draft.members.filter((_, i) => i !== index) })} disabled={draft.members.length === 1} aria-label={`Remover integrante ${index + 1}`}><Trash2 size={11} aria-hidden /></Button>
            </div>
          ))}
          <div className="orch-actions">
            <Button type="button" onClick={() => setDraft({ ...draft, members: [...draft.members, { agentId: '', role: '' }] })}><Plus size={12} aria-hidden /> Integrante</Button>
            <Button type="submit" variant="primary" disabled={!draft.name.trim() || draft.members.some((m) => !m.agentId)}>Salvar equipe</Button>
            <Button type="button" onClick={() => setDraft(null)}>Cancelar</Button>
          </div>
        </form>
      )}
    </div>
  );
}

// ───────────── opções ─────────────

function OptionsSection({ projectPath, settings, act, agents }: { projectPath: string; settings: OrchSettings; act: Act; agents: OrchAgent[] }) {
  const [value, setValue] = useState(settings);
  useEffect(() => setValue(settings), [settings]);
  const save = (next: OrchSettings) => { setValue(next); void act(() => orch.setSettings(projectPath, next)); };
  return (
    <div className="orch-section orch-options">
      <label>Sessões simultâneas no projeto<Input type="number" min={1} max={16} aria-label="Sessões simultâneas" value={value.maxConcurrent} onChange={(event) => setValue({ ...value, maxConcurrent: Number(event.target.value) || 1 })} onBlur={() => save(value)} /></label>
      <label>Sessões simultâneas por agente<Input type="number" min={1} max={8} aria-label="Sessões por agente" value={value.maxPerAgent} onChange={(event) => setValue({ ...value, maxPerAgent: Number(event.target.value) || 1 })} onBlur={() => save(value)} /></label>
      <label className="ck-switch"><Switch checked={value.autoDispatch} onChange={(autoDispatch) => save({ ...value, autoDispatch })} label="Despacho automático" /> <span>Iniciar sozinho as tarefas planejadas com dependências atendidas (respeita limites, aprovações e conflitos)</span></label>
      <label className="ck-switch"><Switch checked={Boolean(value.autoFallback)} onChange={(autoFallback) => save({ ...value, autoFallback })} label="Fallback automático entre agentes" /> <span>Se uma tarefa SOMENTE LEITURA falhar, tentar outro agente compatível e permitido pela política (até 3 tentativas, nunca repete um agente). Tarefas de escrita ou marcadas como irreversíveis nunca são repetidas sozinhas.</span></label>
      <NotificationPrefs />
      <WorkspaceSettings agents={agents} />
      <p className="ag-muted">Os limites protegem a máquina e as cotas dos provedores; não existe teto fixo de três agentes. Agentes diferentes (ou várias sessões do mesmo) rodam em paralelo até esses limites.</p>
    </div>
  );
}

// ───────────── relatório ─────────────

function ReportSection({ projectPath, version }: { projectPath: string; version: string }) {
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setCopied(false); void orch.report(projectPath).then((report) => { setText(report); setError(''); }).catch(() => setError('Não foi possível montar o relatório.')); }, [projectPath, version]);
  const copy = useMemo(() => async () => { try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setError('Não foi possível copiar.'); } }, [text]);
  return (
    <div className="orch-section">
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      <pre className="orch-report" aria-label="Relatório consolidado">{text || 'Sem tarefas ainda.'}</pre>
      <div className="orch-actions"><Button type="button" onClick={() => void copy()} disabled={!text}><ClipboardCopy size={12} aria-hidden /> {copied ? 'Copiado' : 'Copiar relatório'}</Button></div>
      <p className="ag-muted">O relatório lista apenas fatos registrados (status, arquivos alterados, critérios com evidência). Textos escritos pelos agentes aparecem marcados como informados pelo agente.</p>
    </div>
  );
}

/** Preferências de notificação nativa do Workspace ativo (por tipo de evento) e teste real do sistema. */
function NotificationPrefs() {
  const tenant = useTenancyStore((state) => state.active);
  const revision = useTenancyStore((state) => state.revision);
  const [prefs, setPrefs] = useState<NotificationPref[]>([]);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!tenant) return;
    void notifications.prefs(tenant.id).then(setPrefs).catch((caught: unknown) => setMessage(String(caught)));
  }, [tenant, revision]);
  if (!tenant) return null;
  const toggle = (event: string, enabled: boolean) => {
    setPrefs((current) => current.map((p) => (p.event === event ? { ...p, enabled } : p)));
    void notifications.set(tenant.id, event, enabled).catch((caught: unknown) => setMessage(String(caught)));
  };
  const test = async () => {
    setMessage('');
    try { await notifications.sendTest(); setMessage('Notificação de teste enviada. Se não apareceu, verifique as permissões de notificação do sistema para o Cactos.'); }
    catch (caught) { setMessage(`Não foi possível notificar: ${String(caught)}`); }
  };
  return (
    <fieldset className="orch-section" aria-label={`Notificações do Workspace ${tenant.name}`}>
      <legend>Notificações nativas — {tenant.name}</legend>
      {prefs.map((pref) => (
        <label key={pref.event} className="ck-switch"><Switch checked={pref.enabled} onChange={(on) => toggle(pref.event, on)} label={NOTIFICATION_LABELS[pref.event] ?? pref.event} /> <span>{NOTIFICATION_LABELS[pref.event] ?? pref.event}</span></label>
      ))}
      <div><Button variant="ghost" onClick={() => void test()}>Enviar notificação de teste</Button></div>
      {message && <p className="ag-muted" role="status">{message}</p>}
      <p className="ag-muted">Não notifica enquanto a janela está em foco (exceto aprovações). Cada Workspace tem suas próprias preferências.</p>
    </fieldset>
  );
}
