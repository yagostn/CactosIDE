import type { NodeProps } from '@xyflow/react';
import { ListTodo } from 'lucide-react';
import { TaskHubPane } from '../../TaskHubPane';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { parseComments } from '../NodeComments';

/** Tarefas = o Task Hub existente (conectores autorizados, estados reais, erros e "Conectar"/"Tentar novamente"). */
export function TasksNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  return (
    <CanvasNodeFrame
      id={id}
      kind="tasks"
      title={String(data.title ?? 'Tarefas')}
      selected={Boolean(selected)}
      icon={<ListTodo size={14} />}
      comments={parseComments(data.comments)}
      onOpen={{ label: 'Abrir o Task Hub em aba', run: () => actions.openTool('tasks') }}
    >
      <div className="cv-embed"><TaskHubPane project={actions.project} workspace={actions.workspace} /></div>
    </CanvasNodeFrame>
  );
}
