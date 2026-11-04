import { useIdeStore } from '../stores/ide-store';
import { useExecFocus } from '../stores/exec-focus-store';
import { useWorkspaceTabs } from '../stores/workspace-tabs-store';
import { useCanvasCommands } from '../components/canvas/canvas-commands-store';
import type { OrchTask } from './orchestrator';
import type { Project } from '@cactos-ide/shared-types';
import type { NotificationEntry } from './tenancy';

/** Não consome um clique enquanto a lista de projetos ainda é do Workspace anterior. */
export function resolveNotificationProject(
  entry: Pick<NotificationEntry, 'tenantId' | 'projectPath'>,
  loadedTenantId: string,
  projects: Project[],
): { state: 'wait' } | { state: 'missing' } | { state: 'ready'; project: Project } {
  if (loadedTenantId !== entry.tenantId) return { state: 'wait' };
  const project = projects.find((item) => item.path === entry.projectPath);
  return project ? { state: 'ready', project } : { state: 'missing' };
}

/**
 * Navegação entre as três visões da MESMA execução. Nenhuma abre outra sessão de agente:
 * Chat abre a conversa existente, Terminal mostra o log da sessão e o Canvas destaca a tarefa.
 */
export type ExecTarget = Pick<OrchTask, 'id' | 'title' | 'sessionId'>;

const scope = () => {
  const { activeProject, activeWorkspace } = useIdeStore.getState();
  return { projectId: activeProject?.id ?? null, workspaceId: activeWorkspace?.id ?? null };
};

export function openExecInChat(task: ExecTarget): boolean {
  const { projectId, workspaceId } = scope();
  if (!projectId || !task.sessionId) return false;
  const tabs = useWorkspaceTabs.getState();
  const existing = tabs.tabs.find((tab) => tab.kind === 'chat' && tab.projectId === projectId && tab.sessionId === task.sessionId);
  useExecFocus.getState().focus(task.id);
  if (existing) { tabs.activate(existing.id); return true; }
  tabs.open({ kind: 'chat', projectId, workspaceId, title: `Chat · ${task.title.slice(0, 28)}`, cwd: null, sessionId: task.sessionId });
  return true;
}

export function openExecLog(task: ExecTarget): boolean {
  const { projectId, workspaceId } = scope();
  if (!projectId) return false;
  const tabs = useWorkspaceTabs.getState();
  const existing = tabs.tabs.find((tab) => tab.kind === 'tool' && tab.tool === 'exec' && tab.projectId === projectId && tab.taskId === task.id);
  useExecFocus.getState().focus(task.id);
  if (existing) { tabs.activate(existing.id); return true; }
  tabs.open({ kind: 'tool', tool: 'exec', projectId, workspaceId, title: `Execução · ${task.title.slice(0, 24)}`, taskId: task.id });
  return true;
}

/** Garante o Gerenciador de tarefas no Canvas do projeto e foca a tarefa. Devolve false se não há Canvas aberto. */
export function showExecOnCanvas(task: ExecTarget, activate = true): boolean {
  const { projectId } = scope();
  if (!projectId) return false;
  const tabs = useWorkspaceTabs.getState();
  const canvas = tabs.tabs.find((tab) => tab.kind === 'canvas' && tab.projectId === projectId);
  useExecFocus.getState().focus(task.id);
  useCanvasCommands.getState().push({ type: 'orch-task', taskId: task.id });
  if (canvas && activate) tabs.activate(canvas.id);
  return Boolean(canvas);
}
