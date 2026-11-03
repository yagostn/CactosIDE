import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime, runtimeErrorMessage } from './runtime';

/** Orquestração multiagente: tipos (espelham `orch_model.rs`/`orch_store.rs`), chamadas ao backend e lógica pura de exibição. */

export type TaskStatus = 'pending' | 'planned' | 'running' | 'blocked' | 'review' | 'done' | 'failed' | 'cancelled';
export type Priority = 'low' | 'medium' | 'high' | 'urgent';
export type Sandbox = 'read-only' | 'workspace-write';
export type Isolation = 'none' | 'worktree';

export type Evidence = { at: string; by: string; detail: string; exitCode: number | null };
export type Criterion = { id: string; text: string; kind: 'manual' | 'command'; command: string | null; state: 'open' | 'met' | 'failed'; evidence: Evidence | null };

export type OrchTask = {
  id: string;
  projectPath: string;
  title: string;
  description: string;
  kind: 'task' | 'review';
  assignee: string | null;
  priority: Priority;
  status: TaskStatus;
  dependsOn: string[];
  files: string[];
  criteria: Criterion[];
  sandbox: Sandbox;
  isolation: Isolation;
  model: string | null;
  reviewOf: string | null;
  sessionId: string | null;
  worktreePath: string | null;
  branch: string | null;
  baseCheckpoint: string | null;
  result: string | null;
  error: string | null;
  blockedReason: string | null;
  approvalId: string | null;
  changedFiles: string[];
  conflicts: string[];
  attempts: number;
  position: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  endedAt: string | null;
};

export type OrchEvent = { id: string; projectPath: string; taskId: string | null; kind: string; actor: string; message: string; data: Record<string, unknown>; createdAt: string };
export type MemoryKind = 'objective' | 'decision' | 'convention' | 'architecture' | 'result' | 'note';
export type MemoryEntry = { id: string; key: string; kind: MemoryKind; title: string; content: string; tags: string[]; taskId: string | null; author: string; version: number; pinned: boolean; createdAt: string };
export type TeamMember = { agentId: string; role: string };
export type Team = { id: string; name: string; description: string; members: TeamMember[] };
export type OrchSettings = { maxConcurrent: number; maxPerAgent: number; autoDispatch: boolean; autoAssign: boolean; autoFallback?: boolean };

export type PlanTask = { key: string; title: string; description: string; dependsOn: string[]; files: string[]; criteria: { text: string; command: string | null }[]; priority: Priority; sandbox: Sandbox; roleHint: string | null };
export type PlanDraft = { tasks: PlanTask[]; warnings: string[] };
export type PlanRecord = { id: string; projectPath: string; goal: string; agentId: string; sessionId: string | null; status: 'running' | 'ready' | 'failed' | 'accepted' | 'discarded'; draft: PlanDraft | null; error: string | null; createdAt: string };

export type AgentCapabilities = { headless: boolean; structuredEvents: boolean; resume: boolean; cancel: boolean; pause: boolean; images: string; mcpSession: boolean; write: boolean };
export type OrchAgent = { id: string; name: string; installed: boolean; version: string | null; orchestrable: boolean; notes: string[]; capabilities: AgentCapabilities };
export type Suggestion = { agentId: string; score: number; reasons: string[] };

export type Snapshot = { tasks: OrchTask[]; events: OrchEvent[]; memory: MemoryEntry[]; teams: Team[]; plans: PlanRecord[]; settings: OrchSettings };

export type TaskInput = {
  title: string;
  description?: string;
  assignee?: string | null;
  priority?: Priority;
  dependsOn?: string[];
  files?: string[];
  criteria?: { id?: string; text: string; command?: string | null }[];
  sandbox?: Sandbox;
  isolation?: Isolation;
  model?: string | null;
};
export type PlanTaskCommit = { key: string; title: string; description: string; dependsOn: string[]; files: string[]; criteria: { text: string; command: string | null }[]; priority: Priority; sandbox: Sandbox; isolation?: Isolation; assignee: string | null };
export type MemoryInput = { key?: string | null; kind: MemoryKind; title: string; content: string; tags?: string[]; taskId?: string | null; pinned?: boolean };

const unavailable = () => new Error('A orquestração exige a janela desktop do Cactos IDE.');
const call = <T,>(command: string, args?: Record<string, unknown>): Promise<T> => (isTauriRuntime ? invoke<T>(command, args) : Promise.reject(unavailable()));

export const orch = {
  agents: () => call<OrchAgent[]>('orch_agents'),
  snapshot: (projectPath: string) => call<Snapshot>('orch_snapshot', { projectPath }),
  taskEvents: (taskId: string) => call<OrchEvent[]>('orch_task_events', { taskId }),
  create: (projectPath: string, input: TaskInput) => call<OrchTask>('orch_task_create', { projectPath, input }),
  update: (taskId: string, patch: Partial<TaskInput>) => call<OrchTask>('orch_task_update', { taskId, patch }),
  assign: (taskId: string, assignee: string | null) => call<OrchTask>('orch_task_assign', { taskId, assignee }),
  remove: (taskId: string) => call<void>('orch_task_delete', { taskId }),
  start: (taskId: string, options?: { approvalId?: string | null; forceOverlap?: boolean }) => call<OrchTask>('orch_task_start', { taskId, options: options ?? null }),
  cancel: (taskId: string) => call<OrchTask>('orch_task_cancel', { taskId }),
  replan: (taskId: string) => call<OrchTask>('orch_task_replan', { taskId }),
  message: (taskId: string, text: string) => call<void>('orch_task_message', { taskId, text }),
  verify: (taskId: string, criterionId: string) => call<OrchTask>('orch_task_verify', { taskId, criterionId }),
  approveCriterion: (taskId: string, criterionId: string, met: boolean, note?: string) => call<OrchTask>('orch_task_approve_criterion', { taskId, criterionId, met, note: note ?? null }),
  complete: (taskId: string) => call<OrchTask>('orch_task_complete', { taskId }),
  review: (taskId: string, reviewer: string) => call<OrchTask>('orch_task_review', { taskId, reviewer }),
  integrate: (taskId: string) => call<OrchTask>('orch_task_integrate', { taskId }),
  removeWorktree: (taskId: string, deleteBranch: boolean) => call<OrchTask>('orch_task_remove_worktree', { taskId, deleteBranch }),
  suggest: (taskId: string) => call<Suggestion[]>('orch_task_suggest', { taskId }),
  saveMemory: (projectPath: string, input: MemoryInput) => call<MemoryEntry>('orch_memory_save', { projectPath, input }),
  archiveMemory: (projectPath: string, key: string) => call<void>('orch_memory_archive', { projectPath, key }),
  memoryHistory: (projectPath: string, key: string) => call<MemoryEntry[]>('orch_memory_history', { projectPath, key }),
  saveTeam: (team: Omit<Team, 'id'> & { id?: string }) => call<Team>('orch_team_save', { team: { id: '', ...team } }),
  deleteTeam: (teamId: string) => call<void>('orch_team_delete', { teamId }),
  setSettings: (projectPath: string, settings: OrchSettings) => call<OrchSettings>('orch_settings_set', { projectPath, settings }),
  startPlan: (projectPath: string, goal: string, agentId: string) => call<PlanRecord>('orch_plan_start', { projectPath, goal, agentId }),
  commitPlan: (planId: string, tasks: PlanTaskCommit[]) => call<OrchTask[]>('orch_plan_commit', { planId, tasks }),
  discardPlan: (planId: string) => call<PlanRecord>('orch_plan_discard', { planId }),
  adoptSession: (projectPath: string, sessionId: string, prompt: string) => call<OrchTask>('orch_adopt_session', { projectPath, sessionId, prompt }),
  sessionHistory: (taskId: string) => call<{ id: string; sessionId: string; role: string; eventType: string | null; content: string | null; createdAt: string }[]>('orch_task_session_history', { taskId }),
  report: (projectPath: string) => call<string>('orch_report', { projectPath }),
};

// ───────────── apresentação (puro) ─────────────

export const STATUS_LABEL: Record<TaskStatus, string> = {
  pending: 'Pendente', planned: 'Planejada', running: 'Em execução', blocked: 'Bloqueada', review: 'Em revisão', done: 'Concluída', failed: 'Falhou', cancelled: 'Cancelada',
};
export const STATUS_ORDER: TaskStatus[] = ['pending', 'planned', 'running', 'blocked', 'review', 'done', 'failed', 'cancelled'];
export const PRIORITY_LABEL: Record<Priority, string> = { low: 'Baixa', medium: 'Média', high: 'Alta', urgent: 'Urgente' };
export const MEMORY_LABEL: Record<MemoryKind, string> = { objective: 'Objetivo', decision: 'Decisão', convention: 'Convenção', architecture: 'Arquitetura', result: 'Resultado', note: 'Nota' };
export const statusTone = (status: TaskStatus): 'neutral' | 'success' | 'warning' | 'danger' | 'accent' =>
  ({ pending: 'neutral', planned: 'neutral', running: 'accent', blocked: 'warning', review: 'warning', done: 'success', failed: 'danger', cancelled: 'neutral' } as const)[status];

/** Ações que o backend aceita para cada status (a interface só oferece o que será aceito). */
export function taskActions(task: OrchTask): { start: boolean; cancel: boolean; replan: boolean; edit: boolean; delete: boolean; complete: boolean; review: boolean; integrate: boolean } {
  const s = task.status;
  return {
    start: ['planned', 'failed', 'blocked', 'review'].includes(s) && Boolean(task.assignee),
    cancel: ['pending', 'planned', 'running', 'blocked', 'review', 'failed'].includes(s),
    replan: ['failed', 'cancelled', 'blocked', 'review', 'pending'].includes(s) && s !== 'pending',
    edit: s !== 'running' && s !== 'done',
    delete: s !== 'running',
    complete: s === 'review',
    review: task.kind === 'task' && (s === 'review' || s === 'done'),
    integrate: Boolean(task.branch && task.worktreePath) && (s === 'review' || s === 'done'),
  };
}

/** Camadas do grafo de dependências (0 = sem dependências), para a visão de dependências. Ciclos caem na última camada. */
export function dependencyLayers(tasks: OrchTask[]): OrchTask[][] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const resolve = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const task = byId.get(id);
    const parents = [...(task?.dependsOn ?? []), ...(task?.reviewOf ? [task.reviewOf] : [])].filter((p) => byId.has(p));
    const value = parents.length ? Math.max(...parents.map(resolve)) + 1 : 0;
    visiting.delete(id);
    depth.set(id, value);
    return value;
  };
  tasks.forEach((t) => resolve(t.id));
  const layers: OrchTask[][] = [];
  for (const task of tasks) (layers[depth.get(task.id) ?? 0] ??= []).push(task);
  return layers.filter(Boolean);
}

export function progress(tasks: OrchTask[]): { done: number; total: number; running: number; failed: number; percent: number } {
  const counted = tasks.filter((t) => t.status !== 'cancelled');
  const done = counted.filter((t) => t.status === 'done').length;
  return { done, total: counted.length, running: tasks.filter((t) => t.status === 'running').length, failed: tasks.filter((t) => t.status === 'failed').length, percent: counted.length ? Math.round((done / counted.length) * 100) : 0 };
}

export const EVENT_LABEL: Record<string, string> = {
  'task.created': 'Criada', 'task.updated': 'Editada', 'task.assigned': 'Reatribuída', 'task.running': 'Iniciada', 'task.review': 'Em revisão', 'task.done': 'Concluída', 'task.failed': 'Falhou',
  'task.cancelled': 'Cancelada', 'task.blocked': 'Bloqueada', 'task.planned': 'Planejada', 'task.start_failed': 'Início falhou', 'task.integrated': 'Integrada', 'task.deleted': 'Excluída',
  'context.sent': 'Contexto enviado', 'files.changed': 'Arquivos alterados', 'conflict.risk': 'Risco de conflito', 'conflict.detected': 'Conflito', 'worktree.created': 'Worktree criado', 'worktree.removed': 'Worktree removido',
  'checkpoint.skipped': 'Sem checkpoint', 'criterion.met': 'Critério atendido', 'criterion.failed': 'Critério falhou', 'criterion.reopened': 'Critério reaberto', 'message.sent': 'Mensagem', 'review.requested': 'Revisão pedida',
  'memory.saved': 'Memória salva', 'memory.archived': 'Memória arquivada', 'plan.requested': 'Planejamento pedido', 'plan.ready': 'Plano proposto', 'plan.invalid': 'Plano recusado', 'plan.accepted': 'Plano aceito', 'settings.changed': 'Opções alteradas',
  'task.fallback': 'Fallback de agente', 'task.fallback_refused': 'Sem fallback', 'flow.started': 'Fluxo iniciado', 'flow.done': 'Fluxo concluído', 'flow.failed': 'Fluxo falhou', 'flow.cancelled': 'Fluxo cancelado', 'flow.approval': 'Aprovação do fluxo',
};

// ───────────── hook ─────────────

export type Orchestrator = {
  snapshot: Snapshot | null;
  agents: OrchAgent[];
  error: string;
  loading: boolean;
  refresh: () => Promise<void>;
  /** Executa uma ação, mostra o erro como texto e atualiza o estado. Devolve o resultado ou `undefined`. */
  act: <T>(job: () => Promise<T>) => Promise<T | undefined>;
};

/** Estado da orquestração do projeto, atualizado pelo evento `orch-changed` do backend (sem polling na interface). */
export function useOrchestrator(projectPath: string | null): Orchestrator {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [agents, setAgents] = useState<OrchAgent[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const current = useRef(projectPath);
  current.current = projectPath;

  const refresh = useCallback(async () => {
    if (!projectPath || !isTauriRuntime) { setSnapshot(null); return; }
    try {
      const next = await orch.snapshot(projectPath);
      if (current.current === projectPath) { setSnapshot(next); setError(''); }
    } catch (caught) {
      if (current.current === projectPath) setError(runtimeErrorMessage(caught, 'Não foi possível carregar a orquestração.'));
    }
  }, [projectPath]);

  useEffect(() => {
    setSnapshot(null);
    setLoading(Boolean(projectPath) && isTauriRuntime);
    void refresh().finally(() => setLoading(false));
    if (isTauriRuntime) void orch.agents().then(setAgents).catch(() => setAgents([]));
  }, [projectPath, refresh]);

  useEffect(() => {
    if (!projectPath || !isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<string>('orch-changed', (event) => { if (event.payload === projectPath) void refresh(); })
      .then((cleanup) => (disposed ? cleanup() : (unlisten = cleanup)))
      .catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [projectPath, refresh]);

  const act = useCallback(async <T,>(job: () => Promise<T>): Promise<T | undefined> => {
    setError('');
    try {
      const result = await job();
      await refresh();
      return result;
    } catch (caught) {
      await refresh();
      setError(runtimeErrorMessage(caught, 'A operação falhou.'));
      return undefined;
    }
  }, [refresh]);

  return { snapshot, agents, error, loading, refresh, act };
}
