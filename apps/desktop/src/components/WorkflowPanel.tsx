import { useEffect, useMemo, useState } from 'react';
import { askConfirm } from './shared/dialogs';
import { listen } from '@tauri-apps/api/event';
import { Check, GitBranch, PauseCircle, Play, Plus, RefreshCw, Square } from 'lucide-react';
import type { Project, Workspace } from '@cactos-ide/shared-types';
import {
  approveWorkflowStep,
  cancelWorkflow,
  isTauriRuntime,
  listWorkflowGraph,
  listWorkflows,
  pauseWorkflow,
  runtimeErrorMessage,
  resumeWorkflow,
  saveWorkflow,
  saveWorkflowEdge,
  saveWorkflowNode,
  startWorkflow,
  type Workflow,
  type WorkflowGraph,
  type WorkflowNode,
} from '../lib/runtime';

const activeRunStatuses = new Set(['queued', 'running', 'awaiting_approval', 'paused']);
const workflowStatusLabels: Record<string, string> = {
  pending: 'pendente',
  ready: 'pronto',
  queued: 'na fila',
  running: 'executando',
  executing: 'executando',
  awaiting_approval: 'aguardando aprovação',
  paused: 'pausado',
  completed: 'concluído',
  failed: 'falhou',
  cancelled: 'cancelado',
  interrupted: 'interrompido',
};

function workflowStatusLabel(status: string) {
  return workflowStatusLabels[status] ?? status;
}

export function WorkflowPanel({
  project,
  workspace,
}: {
  project: Project | null;
  workspace: Workspace | null;
}) {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [active, setActive] = useState<Workflow | null>(null);
  const [graph, setGraph] = useState<WorkflowGraph>({ nodes: [], edges: [], runs: [] });
  const [name, setName] = useState('Novo fluxo');
  const [mode, setMode] = useState<'manual' | 'automatic'>('manual');
  const [maxAttempts, setMaxAttempts] = useState(2);
  const [nodeTitle, setNodeTitle] = useState('Etapa de agente');
  const [nodeKind, setNodeKind] = useState('implementation');
  const [nodeRole, setNodeRole] = useState('');
  const [nodeModel, setNodeModel] = useState('');
  const [nodePrompt, setNodePrompt] = useState('');
  const [provider, setProvider] = useState('');
  const [nodeContext, setNodeContext] = useState('{}');
  const [nodePermissions, setNodePermissions] = useState('{"sandbox":"read-only"}');
  const [nodeCondition, setNodeCondition] = useState('');
  const [nodeCriteria, setNodeCriteria] = useState('');
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [expandedResults, setExpandedResults] = useState<Set<string>>(new Set());

  const refreshGraph = async (workflowId: string) => {
    try {
      setGraph(await listWorkflowGraph(workflowId));
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível carregar o estado da execução.'));
    }
  };

  const refresh = async () => {
    if (!project) {
      setWorkflows([]);
      setActive(null);
      setGraph({ nodes: [], edges: [], runs: [] });
      return;
    }
    try {
      const items = await listWorkflows(project.path);
      setWorkflows(items);
      const selected = active
        ? (items.find((item) => item.id === active.id) ?? items[0])
        : items[0];
      setActive(selected ?? null);
      if (selected) await refreshGraph(selected.id);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível carregar os workflows.'));
    }
  };

  useEffect(() => {
    void refresh();
  }, [project?.path]);

  useEffect(() => {
    if (!active) return;
    void refreshGraph(active.id);
    if (!isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<unknown>('workflow-event', (event) => {
      const payload = event.payload as { workflowId?: string };
      if (!disposed && payload.workflowId === active.id) void refreshGraph(active.id);
    })
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [active?.id]);

  useEffect(() => {
    const addExternalTask = (event: Event) => {
      const task = (event as CustomEvent<Record<string, unknown>>).detail;
      if (!active || !task?.taskId) {
        setError('Selecione ou crie um workflow antes de adicionar uma tarefa externa.');
        return;
      }
      setBusy(true);
      setError('');
      void saveWorkflowNode({
        workflowId: active.id,
        kind: 'external-task',
        title: String(task.title ?? 'Tarefa externa'),
        provider: null,
        model: null,
        role: 'context',
        prompt: '',
        contextJson: JSON.stringify({
          taskId: String(task.taskId),
          provider: String(task.provider ?? 'external'),
          externalId: String(task.externalId ?? ''),
          externalUrl: typeof task.externalUrl === 'string' ? task.externalUrl : null,
          title: String(task.title ?? 'Tarefa externa'),
          status: String(task.status ?? 'unknown'),
        }),
        permissionsJson: JSON.stringify({ sandbox: 'read-only' }),
        successCriteria: 'Metadados da tarefa externa disponíveis para as etapas seguintes',
      })
        .then(() => refreshGraph(active.id))
        .catch((caught) =>
          setError(runtimeErrorMessage(caught, 'Não foi possível vincular a tarefa ao workflow.')),
        )
        .finally(() => setBusy(false));
    };
    window.addEventListener('cactos-ide:add-task-to-workflow', addExternalTask);
    return () => window.removeEventListener('cactos-ide:add-task-to-workflow', addExternalTask);
  }, [active?.id]);

  const activeRun = graph.runs[0] ?? null;
  const hasActiveRun = activeRun ? activeRunStatuses.has(activeRun.status) : false;
  const completedCount = useMemo(
    () => graph.nodes.filter((node) => node.status === 'completed').length,
    [graph.nodes],
  );

  const create = async () => {
    if (!project || !workspace || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const workflow = await saveWorkflow({
        projectPath: project.path,
        workspaceId: workspace.id,
        name: name.trim(),
        mode,
        maxAttempts: Math.max(1, Math.min(5, maxAttempts)),
      });
      setActive(workflow);
      setWorkflows((current) => [workflow, ...current.filter((item) => item.id !== workflow.id)]);
      setGraph({ nodes: [], edges: [], runs: [] });
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível criar o workflow.'));
    } finally {
      setBusy(false);
    }
  };

  const addNode = async () => {
    if (!active || !nodeTitle.trim() || !nodePrompt.trim()) return;
    let contextJson: string;
    let permissionsJson: string;
    try {
      const context = JSON.parse(nodeContext) as Record<string, unknown>;
      const permissions = JSON.parse(nodePermissions);
      if (
        !context ||
        Array.isArray(context) ||
        typeof context !== 'object' ||
        !permissions ||
        Array.isArray(permissions) ||
        typeof permissions !== 'object'
      )
        throw new Error('Contexto e permissões precisam ser objetos JSON.');
      if (nodeCondition.trim()) context.advanceCondition = nodeCondition.trim();
      else delete context.advanceCondition;
      contextJson = JSON.stringify(context);
      permissionsJson = JSON.stringify(permissions);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Contexto ou permissões JSON inválidos.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await saveWorkflowNode({
        id: editingNodeId,
        workflowId: active.id,
        kind: nodeKind,
        title: nodeTitle.trim(),
        provider: provider.trim() || null,
        model: nodeModel.trim() || null,
        role: nodeRole.trim() || null,
        prompt: nodePrompt.trim(),
        contextJson,
        permissionsJson,
        successCriteria: nodeCriteria.trim(),
      });
      resetNodeForm();
      await refreshGraph(active.id);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível salvar a etapa.'));
    } finally {
      setBusy(false);
    }
  };

  const resetNodeForm = () => {
    setEditingNodeId(null);
    setNodeTitle('Etapa de agente');
    setNodeKind('implementation');
    setNodeRole('');
    setNodeModel('');
    setProvider('');
    setNodePrompt('');
    setNodeContext('{}');
    setNodePermissions('{"sandbox":"read-only"}');
    setNodeCondition('');
    setNodeCriteria('');
  };

  const editNode = (node: WorkflowNode) => {
    let condition = '';
    try {
      const context = JSON.parse(node.contextJson) as Record<string, unknown>;
      condition = typeof context.advanceCondition === 'string' ? context.advanceCondition : '';
    } catch {
      /* mantém o contexto bruto para diagnóstico */
    }
    setEditingNodeId(node.id);
    setNodeTitle(node.title);
    setNodeKind(node.kind);
    setNodeRole(node.role ?? '');
    setNodeModel(node.model ?? '');
    setProvider(node.provider ?? '');
    setNodePrompt(node.prompt);
    setNodeContext(node.contextJson);
    setNodePermissions(node.permissionsJson);
    setNodeCondition(condition);
    setNodeCriteria(node.successCriteria);
    setError('');
  };

  useEffect(() => {
    resetNodeForm();
  }, [active?.id]);

  const connect = async (sourceNodeId: string, targetNodeId: string) => {
    if (!active || sourceNodeId === targetNodeId) return;
    try {
      await saveWorkflowEdge({ workflowId: active.id, sourceNodeId, targetNodeId, label: null });
      await refreshGraph(active.id);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível salvar a dependência.'));
    }
  };

  const start = async () => {
    if (!active) return;
    setBusy(true);
    setError('');
    try {
      await startWorkflow(active.id);
      await refreshGraph(active.id);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível iniciar o workflow.'));
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    if (!activeRun) return;
    setBusy(true);
    setError('');
    try {
      await approveWorkflowStep(activeRun.id);
      if (active) await refreshGraph(active.id);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível aprovar a próxima etapa.'));
    } finally {
      setBusy(false);
    }
  };

  const pause = async () => {
    if (!activeRun) return;
    setBusy(true);
    setError('');
    try {
      await pauseWorkflow(activeRun.id);
      if (active) await refreshGraph(active.id);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível pausar o workflow.'));
    } finally {
      setBusy(false);
    }
  };

  const resume = async () => {
    if (!activeRun) return;
    setBusy(true);
    setError('');
    try {
      await resumeWorkflow(activeRun.id);
      if (active) await refreshGraph(active.id);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível retomar o workflow.'));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!activeRun || !(await askConfirm({ title: 'Cancelar a execução deste workflow?', confirmLabel: 'Cancelar execução', destructive: true }))) return;
    setBusy(true);
    setError('');
    try {
      await cancelWorkflow(activeRun.id);
      if (active) await refreshGraph(active.id);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível cancelar o workflow.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="agents-panel workflow-panel">
      <div className="agents-toolbar">
        <span className="muted-text">Fluxos persistentes · execução local verificável</span>
        <button
          className="icon-button"
          onClick={() => void refresh()}
          title="Atualizar workflows"
          aria-label="Atualizar workflows"
        >
          <RefreshCw size={14} />
        </button>
      </div>
      {error && <p className="form-error agents-error">{error}</p>}
      <section className="permission-panel">
        <div className="section-label">
          <span>NOVO WORKFLOW</span>
        </div>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Nome do workflow"
          aria-label="Nome do workflow"
        />
        <div className="permission-row">
          <label htmlFor="workflow-mode">Execução</label>
          <select
            id="workflow-mode"
            value={mode}
            onChange={(event) => setMode(event.target.value as 'manual' | 'automatic')}
          >
            <option value="manual">Manual · aprova cada transição</option>
            <option value="automatic">Automático · sem pausa entre etapas</option>
          </select>
        </div>
        <div className="permission-row">
          <label htmlFor="workflow-attempts">Tentativas por etapa</label>
          <input
            id="workflow-attempts"
            type="number"
            min={1}
            max={5}
            value={maxAttempts}
            onChange={(event) => setMaxAttempts(Number(event.target.value) || 1)}
            aria-label="Tentativas máximas por etapa"
          />
        </div>
        <button
          className="primary-button"
          onClick={() => void create()}
          disabled={busy || !project || !workspace}
        >
          <Plus size={13} /> Criar fluxo
        </button>
      </section>
      {workflows.length > 0 && (
        <section className="agent-collaboration">
          <div className="section-label">
            <span>FLUXOS DO PROJETO</span>
          </div>
          {workflows.map((workflow) => (
            <button
              className={`workspace-action-row ${active?.id === workflow.id ? 'is-active' : ''}`}
              key={workflow.id}
              onClick={() => setActive(workflow)}
            >
              <GitBranch size={13} />
              <span>{workflow.name}</span>
              <small>
                {workflow.mode} · {workflow.status}
              </small>
            </button>
          ))}
        </section>
      )}
      {active && (
        <section className="agent-collaboration">
          <div className="section-label">
            <span>EXECUÇÃO</span>
            <small>
              {completedCount}/{graph.nodes.length} concluídas
            </small>
          </div>
          <div className="workspace-action-row">
            <span>
              {activeRun
                ? `Run ${activeRun.id.slice(0, 8)} · ${workflowStatusLabel(activeRun.status)}`
                : 'Nenhuma execução iniciada'}
            </span>
            <div className="flex gap-1">
              {!hasActiveRun && (
                <button
                  className="icon-button"
                  onClick={() => void start()}
                  disabled={busy || graph.nodes.length === 0}
                  title="Iniciar workflow"
                  aria-label="Iniciar workflow"
                >
                  <Play size={13} />
                </button>
              )}
              {activeRun?.status === 'awaiting_approval' && (
                <button
                  className="icon-button"
                  onClick={() => void approve()}
                  disabled={busy}
                  title="Aprovar próxima etapa"
                  aria-label="Aprovar próxima etapa"
                >
                  <Check size={13} />
                </button>
              )}
              {activeRun?.status === 'running' && (
                <button className="secondary-button" onClick={() => void pause()} disabled={busy} title="Pausa segura entre etapas; não interrompe o agente atual" aria-label="Pausar workflow entre etapas">
                  <PauseCircle size={14} /> Pausar
                </button>
              )}
              {activeRun?.status === 'paused' && (
                <button className="secondary-button" onClick={() => void resume()} disabled={busy} title="Retoma a execução a partir da próxima etapa pendente" aria-label="Retomar workflow">
                  <Play size={14} /> Retomar
                </button>
              )}
              {hasActiveRun && (
                <button
                  className="icon-button"
                  onClick={() => void cancel()}
                  disabled={busy}
                  title="Cancelar execução"
                  aria-label="Cancelar execução"
                >
                  <Square size={13} />
                </button>
              )}
            </div>
          </div>
          {graph.runs.length > 0 && (
            <div className="workflow-run-history" aria-label="Histórico de execuções">
              <span className="muted-text">Histórico recente</span>
              {graph.runs.slice(0, 5).map((run) => (
                <span key={run.id} className="workflow-run-entry">
                  {run.id.slice(0, 8)} · {workflowStatusLabel(run.status)}
                  {run.endedAt ? ` · ${new Date(run.endedAt).toLocaleString()}` : ''}
                </span>
              ))}
            </div>
          )}
        </section>
      )}
      {active && (
        <section className="agent-collaboration">
          <div className="section-label">
            <span>ETAPAS REAIS</span>
          </div>
          <div className="permission-row">
            <label htmlFor="workflow-node-kind">Tipo</label>
            <select
              id="workflow-node-kind"
              value={nodeKind}
              onChange={(event) => setNodeKind(event.target.value)}
            >
              <option value="implementation">Implementação</option>
              <option value="architecture">Arquitetura</option>
              <option value="review">Revisão</option>
              <option value="tests">Testes / QA</option>
              <option value="documentation">Documentação</option>
              <option value="decision">Decisão / aprovação</option>
              <option value="result">Resultado</option>
            </select>
          </div>
          <input
            value={nodeTitle}
            onChange={(event) => setNodeTitle(event.target.value)}
            placeholder="Título da etapa"
            aria-label="Título da etapa"
          />
          <input
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
            placeholder="Agente: codex, claude ou gemini"
            aria-label="Agente da etapa"
          />
          <div className="workflow-node-fields">
            <input
              value={nodeRole}
              onChange={(event) => setNodeRole(event.target.value)}
              placeholder="Papel (implementador, revisor, QA…)"
              aria-label="Papel da etapa"
            />
            <input
              value={nodeModel}
              onChange={(event) => setNodeModel(event.target.value)}
              placeholder="Modelo opcional (metadado do fluxo)"
              aria-label="Modelo da etapa"
            />
          </div>
          <textarea
            value={nodePrompt}
            onChange={(event) => setNodePrompt(event.target.value)}
            rows={3}
            placeholder="Instrução explícita para o adaptador"
            aria-label="Prompt da etapa"
          />
          <div className="workflow-node-fields">
            <textarea
              value={nodeContext}
              onChange={(event) => setNodeContext(event.target.value)}
              rows={2}
              spellCheck={false}
              placeholder="Contexto JSON autorizado"
              aria-label="Contexto JSON da etapa"
            />
            <textarea
              value={nodePermissions}
              onChange={(event) => setNodePermissions(event.target.value)}
              rows={2}
              spellCheck={false}
              placeholder='Permissões JSON, por exemplo {"sandbox":"read-only"}'
              aria-label="Permissões JSON da etapa"
            />
          </div>
          <input
            value={nodeCondition}
            onChange={(event) => setNodeCondition(event.target.value)}
            placeholder="Condição de avanço (texto para o agente/revisor)"
            aria-label="Condição de avanço"
          />
          <textarea
            value={nodeCriteria}
            onChange={(event) => setNodeCriteria(event.target.value)}
            rows={2}
            placeholder="Critérios de sucesso para revisão humana e contexto do agente"
            aria-label="Critérios de sucesso"
          />
          <div className="flex gap-1.5">
            <button
              className="secondary-button"
              onClick={() => void addNode()}
              disabled={busy || !nodePrompt.trim()}
            >
              <Plus size={13} /> {editingNodeId ? 'Salvar etapa' : 'Adicionar etapa'}
            </button>
            {editingNodeId && (
              <button className="secondary-button" onClick={resetNodeForm} disabled={busy}>
                Cancelar edição
              </button>
            )}
          </div>
          {graph.nodes.map((node, index) => (
            <article className="agent-session" key={node.id}>
              <span
                className={`status-dot ${node.status === 'running' || node.status === 'executing' ? 'green' : node.status === 'failed' ? 'red' : 'amber'}`}
              />
              <div>
                <strong>{node.title}</strong>
                <span>
                  {node.provider ?? 'agente não definido'} · {workflowStatusLabel(node.status)} ·{' '}
                  {node.attempts} tentativa(s)
                </span>
                {node.error && <small className="workflow-node-error">{node.error}</small>}
                {node.resultJson && (
                  <>
                    <button
                      className="secondary-button workflow-result-toggle"
                      onClick={() =>
                        setExpandedResults((current) => {
                          const next = new Set(current);
                          if (next.has(node.id)) next.delete(node.id);
                          else next.add(node.id);
                          return next;
                        })
                      }
                    >
                      {expandedResults.has(node.id) ? 'Ocultar resultado' : 'Ver resultado'}
                    </button>
                    {expandedResults.has(node.id) && (
                      <pre className="workflow-result">{node.resultJson}</pre>
                    )}
                  </>
                )}
              </div>
              {index > 0 && (
                <button
                  className="secondary-button"
                  onClick={() => void connect(graph.nodes[index - 1].id, node.id)}
                >
                  Depender da anterior
                </button>
              )}
            </article>
          ))}
          <div className="flex flex-wrap gap-1">
            {graph.nodes.map((node) => (
              <button
                key={`edit-${node.id}`}
                className="secondary-button"
                onClick={() => editNode(node)}
              >
                Editar {node.title}
              </button>
            ))}
          </div>
          <p className="permission-help">
            <PauseCircle size={13} /> O executor usa sessões reais Codex/Claude/Gemini, transfere
            resultados persistidos entre dependências e limita tentativas ao valor do workflow.
            Gemini permanece somente leitura; outros provedores são recusados até terem transporte
            comprovado.
          </p>
        </section>
      )}
    </section>
  );
}
