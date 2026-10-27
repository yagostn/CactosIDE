import type { NodeProps } from '@xyflow/react';
import { Brain, ListChecks, Workflow } from 'lucide-react';
import { MemoryPanel } from '../../orchestrator/MemoryPanel';
import { SupervisorPanel } from '../../orchestrator/SupervisorPanel';
import { TasksPanel } from '../../orchestrator/TasksPanel';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { parseComments } from '../NodeComments';

const UNAVAILABLE_SSH = 'A orquestração ainda não está disponível em projetos SSH.';

/** Supervisor, Gerenciador de tarefas e Memória = os mesmos painéis, vinculados ao projeto ativo do Canvas. */
export function SupervisorNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  return (
    <CanvasNodeFrame id={id} kind="orchestrator" title={String(data.title ?? 'Supervisor')} selected={Boolean(selected)} icon={<Workflow size={14} />} comments={parseComments(data.comments)}>
      <div className="cv-embed"><SupervisorPanel projectPath={actions.project?.path ?? null} unavailableReason={actions.isRemote ? UNAVAILABLE_SSH : null} /></div>
    </CanvasNodeFrame>
  );
}

export function OrchTasksNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  return (
    <CanvasNodeFrame id={id} kind="orch-tasks" title={String(data.title ?? 'Gerenciador de tarefas')} selected={Boolean(selected)} icon={<ListChecks size={14} />} comments={parseComments(data.comments)}>
      <div className="cv-embed"><TasksPanel projectPath={actions.project?.path ?? null} unavailableReason={actions.isRemote ? UNAVAILABLE_SSH : null} /></div>
    </CanvasNodeFrame>
  );
}

export function OrchMemoryNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  return (
    <CanvasNodeFrame id={id} kind="orch-memory" title={String(data.title ?? 'Memória do projeto')} selected={Boolean(selected)} icon={<Brain size={14} />} comments={parseComments(data.comments)}>
      <div className="cv-embed"><MemoryPanel projectPath={actions.project?.path ?? null} unavailableReason={actions.isRemote ? UNAVAILABLE_SSH : null} /></div>
    </CanvasNodeFrame>
  );
}
