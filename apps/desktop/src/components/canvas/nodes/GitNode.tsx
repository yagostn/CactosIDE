import type { NodeProps } from '@xyflow/react';
import { GitBranch } from 'lucide-react';
import { GitPanel } from '../../right-panel/GitPanel';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { parseComments } from '../NodeComments';

/**
 * Git no Canvas = o MESMO painel Git da IDE (Etapa 2): estado real, stage/unstage/commit, confirmações de
 * descarte/push/pull/fetch e indisponibilidade em SSH. Nenhuma lógica Git é duplicada aqui.
 */
export function GitNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  return (
    <CanvasNodeFrame
      id={id}
      kind="git"
      title={String(data.title ?? 'Git')}
      selected={Boolean(selected)}
      icon={<GitBranch size={14} />}
      comments={parseComments(data.comments)}
      onOpen={{ label: 'Abrir o painel Git da IDE', run: () => actions.openTool('git') }}
    >
      <div className="cv-embed cv-embed--git">
        <GitPanel project={actions.project} active onOpenDiff={actions.openDiff} onOpenFile={actions.openFile} />
      </div>
    </CanvasNodeFrame>
  );
}
