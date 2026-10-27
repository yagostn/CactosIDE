import type { NodeProps } from '@xyflow/react';
import { AgentCliNode, TerminalNode } from './nodes/PtyNode';
import { AttachmentNode } from './nodes/AttachmentNode';
import { BrowserNode } from './nodes/BrowserNode';
import { CheckpointsNode } from './nodes/CheckpointsNode';
import { DrawingNode } from './nodes/DrawingNode';
import { ExternalTaskNode } from './nodes/ExternalTaskNode';
import { GitNode } from './nodes/GitNode';
import { NotesNode } from './nodes/NotesNode';
import { OrchMemoryNode, OrchTasksNode, SupervisorNode } from './nodes/OrchestrationNodes';
import { ProjectNode } from './nodes/ProjectNode';
import { TasksNode } from './nodes/TasksNode';
import { TextNode } from './nodes/TextNode';

/** Escolhe o componente do nó pelo tipo salvo. Tipos desconhecidos/legados (incl. `editor`) viram Bloco de notas. */
export function CanvasNode(props: NodeProps) {
  switch (props.data.kind as string) {
    case 'agent': return <AgentCliNode {...props} />;
    case 'terminal': return <TerminalNode {...props} />;
    case 'git': return <GitNode {...props} />;
    case 'checkpoints': return <CheckpointsNode {...props} />;
    case 'orchestrator': return <SupervisorNode {...props} />;
    case 'orch-tasks': return <OrchTasksNode {...props} />;
    case 'orch-memory': return <OrchMemoryNode {...props} />;
    case 'browser': return <BrowserNode {...props} />;
    case 'tasks': return <TasksNode {...props} />;
    case 'external-task': return <ExternalTaskNode {...props} />;
    case 'text': return <TextNode {...props} />;
    case 'drawing': return <DrawingNode {...props} />;
    case 'attachment': return <AttachmentNode {...props} />;
    case 'project': return <ProjectNode {...props} />;
    case 'editor':
    case 'note':
    default: return <NotesNode {...props} />;
  }
}
