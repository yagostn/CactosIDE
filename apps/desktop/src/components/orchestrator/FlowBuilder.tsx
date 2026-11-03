import { useMemo, useState } from 'react';
import {
  Background,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ArrowLeft,
  Copy,
  Download,
  FileUp,
  Play,
  Plus,
  Save,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  NODE_KINDS,
  flows,
  newNodeId,
  useFlows,
  validateFlow,
  type FlowDef,
  type FlowNode,
  type FlowNodeKind,
  type FlowRecord,
  type FlowRun,
  type RunNode,
  type RunNodeStatus,
} from '../../lib/flows';
import { orch, type OrchAgent, type OrchEvent } from '../../lib/orchestrator';
import { agentDisplayName } from '../../lib/agent-meta';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Controls';
import { Input, Select, Textarea } from '../ui/Inputs';

const KIND_LABEL = Object.fromEntries(NODE_KINDS.map((k) => [k.kind, k.label])) as Record<
  FlowNodeKind,
  string
>;
const STATUS_LABEL: Record<RunNodeStatus, string> = {
  pending: 'Aguardando',
  running: 'Executando',
  waiting_approval: 'Aguarda aprovação',
  done: 'Concluído',
  failed: 'Falhou',
  skipped: 'Pulado',
  cancelled: 'Cancelado',
};
const RUN_LABEL: Record<string, string> = {
  running: 'Em execução',
  completed: 'Concluída',
  failed: 'Falhou',
  cancelled: 'Cancelada',
};
const tone = (status: string): 'neutral' | 'success' | 'danger' | 'warning' | 'accent' =>
  status === 'done' || status === 'completed'
    ? 'success'
    : status === 'failed'
      ? 'danger'
      : status === 'waiting_approval'
        ? 'warning'
        : status === 'running'
          ? 'accent'
          : 'neutral';
const when = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

type NodeData = { node: FlowNode; status?: RunNodeStatus; agentName?: string };

function FlowNodeView({ data, selected }: NodeProps) {
  const { node, status, agentName } = data as NodeData;
  return (
    <div
      className={`fb-node fb-node--${node.kind}${selected ? ' is-selected' : ''}${status ? ` is-${status}` : ''}`}
      data-testid={`fb-node-${node.id}`}
    >
      <Handle type="target" position={Position.Left} />
      <small className="fb-node-kind">
        {KIND_LABEL[node.kind]}
        {status ? ` · ${STATUS_LABEL[status]}` : ''}
      </small>
      <strong className="fb-node-title">{node.title}</strong>
      {agentName && <small className="ag-muted">{agentName}</small>}
      {node.kind === 'validation' && node.command && (
        <code className="fb-node-code">{node.command}</code>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { flow: FlowNodeView };

function Graph({
  def,
  onChange,
  runNodes,
  selected,
  onSelect,
  height = 340,
}: {
  def: FlowDef;
  onChange?: (next: FlowDef) => void;
  runNodes?: RunNode[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  height?: number;
}) {
  const editable = Boolean(onChange);
  const rfNodes = useMemo(
    () =>
      def.nodes.map((n) => ({
        id: n.id,
        type: 'flow',
        position: { x: n.x, y: n.y },
        selected: n.id === selected,
        data: {
          node: n,
          status: runNodes?.find((r) => r.nodeId === n.id)?.status,
          agentName: n.agent ? agentDisplayName(n.agent) : undefined,
        } satisfies NodeData,
      })),
    [def.nodes, runNodes, selected],
  );
  const rfEdges = useMemo(
    () =>
      def.edges.map((e) => ({
        id: `${e.from}->${e.to}${e.branch ? `:${e.branch}` : ''}`,
        source: e.from,
        target: e.to,
        label: e.branch ? (e.branch === 'true' ? 'sim' : 'não') : undefined,
        animated: runNodes?.find((r) => r.nodeId === e.from)?.status === 'running',
      })),
    [def.edges, runNodes],
  );

  const onNodesChange = (changes: NodeChange[]) => {
    if (!onChange) {
      for (const c of changes) if (c.type === 'select' && c.selected) onSelect(c.id);
      return;
    }
    let next = def;
    for (const c of changes) {
      if (c.type === 'position' && c.position)
        next = {
          ...next,
          nodes: next.nodes.map((n) =>
            n.id === c.id
              ? { ...n, x: Math.round(c.position!.x), y: Math.round(c.position!.y) }
              : n,
          ),
        };
      else if (c.type === 'remove')
        next = {
          nodes: next.nodes.filter((n) => n.id !== c.id),
          edges: next.edges.filter((e) => e.from !== c.id && e.to !== c.id),
        };
      else if (c.type === 'select' && c.selected) onSelect(c.id);
    }
    if (next !== def) onChange(next);
  };
  const onEdgesChange = (changes: EdgeChange[]) => {
    if (!onChange) return;
    const removed = new Set(changes.filter((c) => c.type === 'remove').map((c) => c.id));
    if (removed.size)
      onChange({
        ...def,
        edges: def.edges.filter(
          (e) => !removed.has(`${e.from}->${e.to}${e.branch ? `:${e.branch}` : ''}`),
        ),
      });
  };
  const onConnect = (c: Connection) => {
    if (!onChange || !c.source || !c.target || c.source === c.target) return;
    if (def.edges.some((e) => e.from === c.source && e.to === c.target)) return;
    const from = def.nodes.find((n) => n.id === c.source);
    let branch: 'true' | 'false' | null = null;
    if (from?.kind === 'condition') {
      const used = def.edges.filter((e) => e.from === from.id).map((e) => e.branch);
      branch = !used.includes('true') ? 'true' : !used.includes('false') ? 'false' : null;
      if (!branch) return; // uma condição só tem dois ramos
    }
    onChange({ ...def, edges: [...def.edges, { from: c.source, to: c.target, branch }] });
  };

  return (
    // Provider PRÓPRIO: o Supervisor vive dentro do Canvas (outro React Flow); sem isto o grafo do fluxo sobrescreveria os nós do Canvas.
    <ReactFlowProvider>
      <div className="fb-graph" style={{ height }} aria-label="Grafo do fluxo">
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={nodeTypes}
          fitView
          proOptions={{ hideAttribution: true }}
          nodesDraggable={editable}
          nodesConnectable={editable}
          elementsSelectable
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onPaneClick={() => onSelect(null)}
          deleteKeyCode={editable ? ['Backspace', 'Delete'] : null}
          minZoom={0.3}
        >
          <Background gap={20} />
        </ReactFlow>
      </div>
    </ReactFlowProvider>
  );
}

type Props = { projectPath: string | null; agents: OrchAgent[] };

/** Workflow Builder dentro do Supervisor do Canvas. Cada nó de trabalho vira uma tarefa do orquestrador; aqui só se desenha e acompanha. */
export function FlowBuilder({ projectPath, agents }: Props) {
  const { list, templates, runs, error, act } = useFlows(projectPath);
  const [mode, setMode] = useState<'home' | 'edit' | 'run'>('home');
  const [editing, setEditing] = useState<{
    id: string | null;
    name: string;
    description: string;
    def: FlowDef;
  } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importText, setImportText] = useState('');
  const [note, setNote] = useState('');
  const usable = agents.filter((a) => a.installed && a.orchestrable);
  const run = runs.find((r) => r.id === runId) ?? null;

  const openEditor = (flow: FlowRecord | null) => {
    setEditing(
      flow
        ? { id: flow.id, name: flow.name, description: flow.description, def: flow.definition }
        : { id: null, name: 'Novo fluxo', description: '', def: { nodes: [], edges: [] } },
    );
    setSelected(null);
    setMode('edit');
  };

  if (mode === 'edit' && editing) {
    const problem = validateFlow(editing.def);
    const node = editing.def.nodes.find((n) => n.id === selected) ?? null;
    const patch = (changes: Partial<FlowNode>) =>
      setEditing({
        ...editing,
        def: {
          ...editing.def,
          nodes: editing.def.nodes.map((n) => (n.id === selected ? { ...n, ...changes } : n)),
        },
      });
    const addNode = (kind: FlowNodeKind) => {
      const id = newNodeId(editing.def, kind);
      const maxX = editing.def.nodes.reduce((m, n) => Math.max(m, n.x), -260);
      const created: FlowNode = {
        id,
        kind,
        title: KIND_LABEL[kind],
        prompt: '',
        agent: null,
        sandbox: null,
        command: kind === 'validation' ? 'git diff --check' : null,
        x: maxX + 260,
        y: 0,
      };
      setEditing({ ...editing, def: { ...editing.def, nodes: [...editing.def.nodes, created] } });
      setSelected(id);
    };
    const save = async () => {
      const saved = await act(() =>
        flows.save({
          id: editing.id,
          name: editing.name,
          description: editing.description,
          definition: editing.def,
        }),
      );
      if (saved) {
        setEditing({ ...editing, id: saved.id });
        setNote('Fluxo salvo.');
      }
    };
    const execute = async () => {
      if (!projectPath) return;
      const saved = await act(() =>
        flows.save({
          id: editing.id,
          name: editing.name,
          description: editing.description,
          definition: editing.def,
        }),
      );
      if (!saved) return;
      const started = await act(() => flows.start(saved.id, projectPath));
      if (started) {
        setRunId(started.id);
        setMode('run');
      }
    };
    return (
      <section className="orch-section" aria-label="Editor de fluxo">
        <div className="fb-toolbar">
          <Button variant="ghost" onClick={() => setMode('home')}>
            <ArrowLeft size={13} aria-hidden /> Fluxos
          </Button>
          <Input
            aria-label="Nome do fluxo"
            value={editing.name}
            maxLength={120}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          />
          <Button onClick={() => void save()} disabled={Boolean(problem)}>
            <Save size={13} aria-hidden /> Salvar
          </Button>
          <Button onClick={() => void execute()} disabled={Boolean(problem) || !projectPath}>
            <Play size={13} aria-hidden /> Executar
          </Button>
        </div>
        <div className="fb-palette" role="group" aria-label="Adicionar nó">
          {NODE_KINDS.map((k) => (
            <Button key={k.kind} variant="ghost" title={k.hint} onClick={() => addNode(k.kind)}>
              <Plus size={12} aria-hidden /> {k.label}
            </Button>
          ))}
        </div>
        <Graph
          def={editing.def}
          onChange={(def) => setEditing({ ...editing, def })}
          selected={selected}
          onSelect={setSelected}
        />
        {problem ? (
          <p className="ag-muted" role="status">
            ⚠ {problem}
          </p>
        ) : (
          <p className="ag-muted" role="status">
            Fluxo válido.
          </p>
        )}
        {error && (
          <p role="alert" className="cx-form-error">
            {error}
          </p>
        )}
        {note && !error && (
          <p className="ag-muted" role="status">
            {note}
          </p>
        )}
        {node ? (
          <div className="fb-inspector" aria-label={`Configurar nó ${node.title}`}>
            <label className="cx-label" htmlFor="fb-title">
              Título
            </label>
            <Input
              id="fb-title"
              value={node.title}
              maxLength={120}
              onChange={(e) => patch({ title: e.target.value })}
            />
            {['planner', 'agent', 'validation'].includes(node.kind) && (
              <>
                <label className="cx-label" htmlFor="fb-agent">
                  Agente
                </label>
                <Select
                  id="fb-agent"
                  value={node.agent ?? ''}
                  onChange={(e) => patch({ agent: e.target.value || null })}
                >
                  <option value="">Automático (Smart Router)</option>
                  {usable.map((a) => (
                    <option key={a.id} value={a.id}>
                      {agentDisplayName(a.id)}
                    </option>
                  ))}
                </Select>
                <label className="cx-label" htmlFor="fb-prompt">
                  Instruções
                </label>
                <Textarea
                  id="fb-prompt"
                  rows={4}
                  value={node.prompt}
                  maxLength={8000}
                  onChange={(e) => patch({ prompt: e.target.value })}
                />
              </>
            )}
            {node.kind === 'agent' && (
              <>
                <label className="cx-label" htmlFor="fb-sandbox">
                  Modo
                </label>
                <Select
                  id="fb-sandbox"
                  value={node.sandbox ?? 'read-only'}
                  onChange={(e) =>
                    patch({ sandbox: e.target.value as 'read-only' | 'workspace-write' })
                  }
                >
                  <option value="read-only">Somente leitura</option>
                  <option value="workspace-write">Escrita em worktree isolado</option>
                </Select>
              </>
            )}
            {node.kind === 'validation' && (
              <>
                <label className="cx-label" htmlFor="fb-command">
                  Comando verificado
                </label>
                <Input
                  id="fb-command"
                  value={node.command ?? ''}
                  onChange={(e) => patch({ command: e.target.value })}
                />
              </>
            )}
            <Button
              variant="ghost"
              onClick={() =>
                setEditing({
                  ...editing,
                  def: {
                    nodes: editing.def.nodes.filter((n) => n.id !== node.id),
                    edges: editing.def.edges.filter((e) => e.from !== node.id && e.to !== node.id),
                  },
                })
              }
            >
              <Trash2 size={13} aria-hidden /> Remover nó
            </Button>
          </div>
        ) : (
          <p className="ag-muted">
            Selecione um nó para configurá-lo. Arraste de uma alça à outra para conectar; Delete
            remove o item selecionado.
          </p>
        )}
      </section>
    );
  }

  if (mode === 'run' && run)
    return (
      <RunView
        run={run}
        projectPath={projectPath}
        act={act}
        error={error}
        onBack={() => setMode('home')}
        onRerun={async () => {
          if (projectPath) {
            const r = await act(() => flows.start(run.flowId, projectPath));
            if (r) setRunId(r.id);
          }
        }}
      />
    );

  return (
    <section className="orch-section" aria-label="Fluxos">
      {error && (
        <p role="alert" className="cx-form-error">
          {error}
        </p>
      )}
      <div className="fb-toolbar">
        <Button onClick={() => openEditor(null)}>
          <Plus size={13} aria-hidden /> Novo fluxo
        </Button>
        <Button variant="ghost" onClick={() => setImporting((v) => !v)}>
          <Upload size={13} aria-hidden /> Importar
        </Button>
      </div>
      {importing && (
        <div className="fb-import">
          <Textarea
            aria-label="Conteúdo do fluxo exportado"
            rows={5}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="Cole aqui o JSON exportado de um fluxo"
          />
          <Button
            disabled={!importText.trim()}
            onClick={() =>
              void act(() => flows.importText(importText)).then((f) => {
                if (f) {
                  setImporting(false);
                  setImportText('');
                  setNote(`Importado: ${f.name}`);
                }
              })
            }
          >
            <FileUp size={13} aria-hidden /> Importar fluxo
          </Button>
        </div>
      )}
      {note && (
        <p className="ag-muted" role="status">
          {note}
        </p>
      )}
      <h4 className="fb-h">Meus fluxos</h4>
      {list.length === 0 && (
        <p className="ag-muted">Nenhum fluxo neste Workspace. Comece por um template abaixo.</p>
      )}
      <ul className="fb-list">
        {list.map((flow) => (
          <li key={flow.id}>
            <div>
              <strong>{flow.name}</strong>{' '}
              <span className="ag-muted">
                v{flow.version} · {flow.definition.nodes.length} nós · {when(flow.updatedAt)}
              </span>
            </div>
            <div className="fb-actions">
              <Button variant="ghost" onClick={() => openEditor(flow)}>
                Editar
              </Button>
              <Button
                variant="ghost"
                disabled={!projectPath}
                onClick={async () => {
                  if (projectPath) {
                    const r = await act(() => flows.start(flow.id, projectPath));
                    if (r) {
                      setRunId(r.id);
                      setMode('run');
                    }
                  }
                }}
              >
                <Play size={12} aria-hidden /> Executar
              </Button>
              <Button
                variant="ghost"
                title="Duplicar"
                onClick={() => void act(() => flows.duplicate(flow.id))}
              >
                <Copy size={12} aria-hidden />
              </Button>
              <Button
                variant="ghost"
                title="Copiar JSON exportado"
                onClick={async () => {
                  const text = await act(() => flows.exportText(flow.id));
                  if (text) {
                    try {
                      await navigator.clipboard.writeText(text);
                      setNote('JSON do fluxo copiado.');
                    } catch {
                      setImportText(text);
                      setImporting(true);
                      setNote('Copie o JSON abaixo.');
                    }
                  }
                }}
              >
                <Download size={12} aria-hidden />
              </Button>
              <Button
                variant="ghost"
                title="Excluir"
                onClick={() => void act(() => flows.remove(flow.id))}
              >
                <Trash2 size={12} aria-hidden />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <h4 className="fb-h">Templates</h4>
      <ul className="fb-list">
        {templates.map((t) => (
          <li key={t.key}>
            <div>
              <strong>{t.name}</strong>
              <br />
              <span className="ag-muted">{t.description}</span>
            </div>
            <div className="fb-actions">
              <Button
                variant="ghost"
                onClick={() =>
                  void act(() => flows.fromTemplate(t.key)).then((f) => f && openEditor(f))
                }
              >
                Usar
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <h4 className="fb-h">Histórico de execuções</h4>
      {runs.length === 0 && <p className="ag-muted">Nenhuma execução neste projeto.</p>}
      <ul className="fb-list">
        {runs.map((r) => (
          <li key={r.id}>
            <div>
              <strong>{r.flowName}</strong>{' '}
              <Badge tone={tone(r.status)}>{RUN_LABEL[r.status] ?? r.status}</Badge>{' '}
              <span className="ag-muted">{when(r.createdAt)}</span>
            </div>
            <div className="fb-actions">
              <Button
                variant="ghost"
                onClick={() => {
                  setRunId(r.id);
                  setMode('run');
                }}
              >
                Abrir
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RunView({
  run,
  projectPath,
  act,
  error,
  onBack,
  onRerun,
}: {
  run: FlowRun;
  projectPath: string | null;
  act: <T>(job: () => Promise<T>) => Promise<T | undefined>;
  error: string;
  onBack: () => void;
  onRerun: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [logs, setLogs] = useState<Record<string, OrchEvent[]>>({});
  const state = run.nodes.find((n) => n.nodeId === selected) ?? null;
  const node = run.definition.nodes.find((n) => n.id === selected) ?? null;
  const counts = run.nodes.reduce<Record<string, number>>(
    (acc, n) => ({ ...acc, [n.status]: (acc[n.status] ?? 0) + 1 }),
    {},
  );
  const loadLogs = async (taskId: string) => {
    const events = await orch.taskEvents(taskId).catch(() => []);
    setLogs((prev) => ({ ...prev, [taskId]: events }));
  };
  return (
    <section className="orch-section" aria-label="Execução do fluxo">
      <div className="fb-toolbar">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft size={13} aria-hidden /> Fluxos
        </Button>
        <strong>{run.flowName}</strong>
        <Badge tone={tone(run.status)}>{RUN_LABEL[run.status] ?? run.status}</Badge>
        {run.status === 'running' ? (
          <Button variant="ghost" onClick={() => void act(() => flows.cancel(run.id))}>
            <Square size={12} aria-hidden /> Cancelar
          </Button>
        ) : (
          <Button variant="ghost" disabled={!projectPath} onClick={onRerun}>
            <Play size={12} aria-hidden /> Executar novamente
          </Button>
        )}
      </div>
      <p className="ag-muted">
        {Object.entries(counts)
          .map(([s, c]) => `${c} ${STATUS_LABEL[s as RunNodeStatus]?.toLowerCase() ?? s}`)
          .join(' · ')}
      </p>
      {run.error && (
        <p role="alert" className="cx-form-error">
          {run.error}
        </p>
      )}
      {error && (
        <p role="alert" className="cx-form-error">
          {error}
        </p>
      )}
      <Graph def={run.definition} runNodes={run.nodes} selected={selected} onSelect={setSelected} />
      <ul className="fb-list" aria-label="Etapas da execução">
        {run.definition.nodes.map((n) => {
          const s = run.nodes.find((x) => x.nodeId === n.id);
          return (
            <li key={n.id}>
              <div>
                <button type="button" className="fb-link" onClick={() => setSelected(n.id)}>
                  {n.title}
                </button>{' '}
                <small className="ag-muted">{KIND_LABEL[n.kind]}</small>{' '}
                <Badge tone={tone(s?.status ?? 'pending')}>
                  {STATUS_LABEL[s?.status ?? 'pending']}
                </Badge>
                {s?.error && <div className="cx-form-error">{s.error}</div>}
              </div>
              {s?.status === 'waiting_approval' && n.kind === 'approval' && (
                <div className="fb-actions">
                  <Button onClick={() => void act(() => flows.decide(run.id, n.id, true))}>
                    Aprovar
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => void act(() => flows.decide(run.id, n.id, false))}
                  >
                    Rejeitar
                  </Button>
                </div>
              )}
              {s?.status === 'waiting_approval' && n.kind !== 'approval' && (
                <small className="ag-muted">Aprove a escrita na aba Tarefas</small>
              )}
            </li>
          );
        })}
      </ul>
      {node && state && (
        <div className="fb-inspector" aria-label={`Detalhes de ${node.title}`}>
          <strong>{node.title}</strong>
          {state.outcome && (
            <p className="ag-muted">
              Resultado da condição/validação: {state.outcome === 'true' ? 'verdadeiro' : 'falso'}
            </p>
          )}
          {state.result && <pre className="fb-result">{state.result}</pre>}
          {state.taskId && (
            <>
              <Button variant="ghost" onClick={() => void loadLogs(state.taskId as string)}>
                Ver registro da tarefa
              </Button>
              {(logs[state.taskId] ?? []).length > 0 && (
                <ol className="orch-events" aria-label="Registro da tarefa">
                  {(logs[state.taskId] ?? []).map((e) => (
                    <li key={e.id}>
                      <time className="ag-muted">{when(e.createdAt)}</time> <span>{e.message}</span>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
