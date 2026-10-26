import type { NodeProps } from '@xyflow/react';
import { FolderKanban } from 'lucide-react';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { parseComments } from '../NodeComments';

/** Nó "Projeto" de modelos antigos: mostra nome e caminho e leva ao explorador de arquivos. */
export function ProjectNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  const path = typeof data.path === 'string' ? data.path : actions.project?.path ?? '';
  return (
    <CanvasNodeFrame id={id} kind="note" title={String(data.title ?? 'Projeto')} selected={Boolean(selected)} icon={<FolderKanban size={14} />} comments={parseComments(data.comments)} onOpen={{ label: 'Abrir arquivos', run: () => actions.openTool('project') }} resizable>
      <div className="cv-task"><code>{path}</code></div>
    </CanvasNodeFrame>
  );
}
