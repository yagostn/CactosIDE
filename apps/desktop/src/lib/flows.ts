import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime, runtimeErrorMessage } from './runtime';
import { useTenancyStore } from '../stores/tenancy-store';

/** Workflow Builder: tipos (espelham `flows.rs`) e chamadas. A execução acontece no orquestrador; aqui só há definição e acompanhamento. */

export type FlowNodeKind =
  'planner' | 'agent' | 'validation' | 'condition' | 'approval' | 'integration' | 'result';
export type FlowNode = {
  id: string;
  kind: FlowNodeKind;
  title: string;
  agent?: string | null;
  prompt: string;
  sandbox?: 'read-only' | 'workspace-write' | null;
  command?: string | null;
  x: number;
  y: number;
};
export type FlowEdge = { from: string; to: string; branch?: 'true' | 'false' | null };
export type FlowDef = { nodes: FlowNode[]; edges: FlowEdge[] };
export type FlowRecord = {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  definition: FlowDef;
  templateKey: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};
export type FlowTemplate = { key: string; name: string; description: string; definition: FlowDef };
export type RunNodeStatus =
  'pending' | 'running' | 'waiting_approval' | 'done' | 'failed' | 'skipped' | 'cancelled';
export type RunNode = {
  nodeId: string;
  status: RunNodeStatus;
  taskId: string | null;
  outcome: string | null;
  result: string | null;
  error: string | null;
  startedAt: string | null;
  endedAt: string | null;
};
export type RunStatus = 'running' | 'completed' | 'failed' | 'cancelled';
export type FlowRun = {
  id: string;
  flowId: string;
  flowName: string;
  tenantId: string;
  projectPath: string;
  status: RunStatus;
  definition: FlowDef;
  error: string | null;
  createdAt: string;
  endedAt: string | null;
  nodes: RunNode[];
};

export const NODE_KINDS: { kind: FlowNodeKind; label: string; hint: string }[] = [
  { kind: 'planner', label: 'Planner', hint: 'Agente somente leitura que produz um plano' },
  {
    kind: 'agent',
    label: 'Agente',
    hint: 'Agente que executa uma tarefa (leitura ou escrita isolada)',
  },
  { kind: 'validation', label: 'Validação', hint: 'Comando verificado pela Cactos, com evidência' },
  {
    kind: 'condition',
    label: 'Condição',
    hint: 'Ramifica: todas as entradas concluídas → verdadeiro',
  },
  { kind: 'approval', label: 'Aprovação', hint: 'Pausa até você aprovar ou rejeitar' },
  {
    kind: 'integration',
    label: 'Integração',
    hint: 'Mescla as branches das tarefas (exige aprovação antes)',
  },
  { kind: 'result', label: 'Resultado', hint: 'Consolida o relatório das etapas anteriores' },
];

const call = <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
  isTauriRuntime
    ? invoke<T>(command, args)
    : Promise.reject(new Error('Os fluxos exigem a janela desktop do Cactos IDE.'));

export const flows = {
  templates: () => call<FlowTemplate[]>('flow_templates'),
  list: () => call<FlowRecord[]>('flow_list'),
  save: (input: { id?: string | null; name: string; description: string; definition: FlowDef }) =>
    call<FlowRecord>('flow_save', {
      id: input.id ?? null,
      name: input.name,
      description: input.description,
      definition: input.definition,
    }),
  fromTemplate: (key: string) => call<FlowRecord>('flow_from_template', { key }),
  remove: (id: string) => call<void>('flow_delete', { id }),
  duplicate: (id: string) => call<FlowRecord>('flow_duplicate', { id }),
  exportText: (id: string) => call<string>('flow_export', { id }),
  importText: (text: string) => call<FlowRecord>('flow_import', { text }),
  start: (flowId: string, projectPath: string) =>
    call<FlowRun>('flow_run_start', { flowId, projectPath }),
  runs: (projectPath: string) => call<FlowRun[]>('flow_runs', { projectPath }),
  cancel: (runId: string) => call<FlowRun>('flow_run_cancel', { runId }),
  decide: (runId: string, nodeId: string, approve: boolean) =>
    call<FlowRun>('flow_run_decide', { runId, nodeId, approve }),
};

/** Validação no cliente (o backend valida de novo): devolve a primeira mensagem de erro ou null. */
export function validateFlow(def: FlowDef): string | null {
  if (def.nodes.length === 0) return 'Adicione ao menos um nó.';
  const ids = new Set(def.nodes.map((n) => n.id));
  if (ids.size !== def.nodes.length) return 'Há ids de nó repetidos.';
  for (const n of def.nodes) {
    if (!n.title.trim()) return 'Todo nó precisa de título.';
    if (['planner', 'agent', 'validation'].includes(n.kind) && !n.prompt.trim())
      return `O nó “${n.title}” precisa de um prompt.`;
    if (n.kind === 'validation' && !n.command?.trim())
      return `A validação “${n.title}” precisa de um comando.`;
    if (
      ['condition', 'approval', 'integration', 'result'].includes(n.kind) &&
      !def.edges.some((e) => e.to === n.id)
    )
      return `O nó “${n.title}” precisa de uma entrada.`;
  }
  for (const e of def.edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) return 'Há uma conexão inválida.';
    const from = def.nodes.find((n) => n.id === e.from);
    if (from?.kind === 'condition' && !e.branch)
      return 'Conexões de uma condição precisam do ramo verdadeiro/falso.';
  }
  const incoming = new Map<string, number>();
  def.nodes.forEach((n) => incoming.set(n.id, 0));
  def.edges.forEach((e) => incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1));
  const queue = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length) {
    const id = queue.shift() as string;
    visited += 1;
    def.edges
      .filter((e) => e.from === id)
      .forEach((e) => {
        incoming.set(e.to, (incoming.get(e.to) ?? 1) - 1);
        if (incoming.get(e.to) === 0) queue.push(e.to);
      });
  }
  if (visited !== def.nodes.length) return 'O fluxo tem um ciclo.';
  for (const n of def.nodes.filter((x) => x.kind === 'integration')) {
    const seen = new Set<string>();
    const stack = [n.id];
    let approved = false;
    while (stack.length) {
      const current = stack.pop() as string;
      for (const e of def.edges.filter((x) => x.to === current)) {
        if (seen.has(e.from)) continue;
        seen.add(e.from);
        if (def.nodes.find((x) => x.id === e.from)?.kind === 'approval') approved = true;
        stack.push(e.from);
      }
    }
    if (!approved) return `A integração “${n.title}” precisa de uma aprovação antes dela.`;
  }
  return null;
}

export function newNodeId(def: FlowDef, kind: FlowNodeKind): string {
  let i = def.nodes.length + 1;
  while (def.nodes.some((n) => n.id === `${kind}-${i}`)) i += 1;
  return `${kind}-${i}`;
}

/** Fluxos do Workspace ativo e execuções do projeto, atualizados por eventos (sem polling na interface). */
export function useFlows(projectPath: string | null) {
  const revision = useTenancyStore((s) => s.revision);
  const [list, setList] = useState<FlowRecord[]>([]);
  const [templates, setTemplates] = useState<FlowTemplate[]>([]);
  const [runs, setRuns] = useState<FlowRun[]>([]);
  const [error, setError] = useState('');
  const current = useRef(projectPath);
  current.current = projectPath;

  const refresh = useCallback(async () => {
    if (!isTauriRuntime) return;
    try {
      const [flowsNow, runsNow] = await Promise.all([
        flows.list(),
        projectPath ? flows.runs(projectPath) : Promise.resolve([] as FlowRun[]),
      ]);
      if (current.current === projectPath) {
        setList(flowsNow);
        setRuns(runsNow);
        setError('');
      }
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível carregar os fluxos.'));
    }
  }, [projectPath]);

  useEffect(() => {
    void refresh();
    if (isTauriRuntime)
      void flows
        .templates()
        .then(setTemplates)
        .catch(() => setTemplates([]));
  }, [refresh, revision]);

  useEffect(() => {
    if (!projectPath || !isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<string>('orch-changed', (event) => {
      if (event.payload === projectPath) void refresh();
    })
      .then((cleanup) => (disposed ? cleanup() : (unlisten = cleanup)))
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [projectPath, refresh]);

  const act = useCallback(
    async <T>(job: () => Promise<T>): Promise<T | undefined> => {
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
    },
    [refresh],
  );

  return { list, templates, runs, error, refresh, act };
}
