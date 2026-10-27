import type { NodeProps } from '@xyflow/react';
import { History } from 'lucide-react';
import { CheckpointsPanel } from '../../checkpoints/CheckpointsPanel';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { parseComments } from '../NodeComments';

/** Checkpoints no Canvas = o MESMO painel da IDE, vinculado ao projeto ativo (indisponível em SSH). */
export function CheckpointsNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  return (
    <CanvasNodeFrame id={id} kind="checkpoints" title={String(data.title ?? 'Checkpoints')} selected={Boolean(selected)} icon={<History size={14} />} comments={parseComments(data.comments)}>
      <div className="cv-embed">
        <CheckpointsPanel
          projectPath={actions.project?.path ?? null}
          unavailableReason={actions.isRemote ? 'Checkpoints ainda não estão disponíveis em projetos SSH.' : null}
          onOpenDiff={(path, original) => actions.openDiff(path, original)}
        />
      </div>
    </CanvasNodeFrame>
  );
}
