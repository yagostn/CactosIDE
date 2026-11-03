import { beforeEach, describe, expect, it } from 'vitest';
import { useIdeStore } from '../stores/ide-store';
import { useWorkspaceTabs } from '../stores/workspace-tabs-store';
import { useExecFocus } from '../stores/exec-focus-store';
import { useCanvasCommands } from '../components/canvas/canvas-commands-store';
import { openExecInChat, openExecLog, showExecOnCanvas } from './exec-nav';

const task = { id: 't1', title: 'Explique o projeto', sessionId: 's1' };

describe('navegação da execução (Chat ↔ Canvas ↔ Terminal)', () => {
  beforeEach(() => {
    useWorkspaceTabs.getState().reset();
    useCanvasCommands.getState().take();
    useExecFocus.getState().focus(null);
    useIdeStore.setState({ activeProject: { id: 'p1', name: 'P', path: '/p' } as never, activeWorkspace: null });
  });

  it('abre a conversa existente em vez de duplicar a aba e foca a tarefa', () => {
    expect(openExecInChat(task)).toBe(true);
    expect(openExecInChat(task)).toBe(true);
    expect(useWorkspaceTabs.getState().tabs.filter((tab) => tab.kind === 'chat' && tab.sessionId === 's1')).toHaveLength(1);
    expect(useExecFocus.getState().taskId).toBe('t1');
  });

  it('não abre chat para tarefa sem sessão', () => {
    expect(openExecInChat({ ...task, sessionId: null })).toBe(false);
  });

  it('abre um único log por execução', () => {
    openExecLog(task);
    openExecLog(task);
    expect(useWorkspaceTabs.getState().tabs.filter((tab) => tab.tool === 'exec' && tab.taskId === 't1')).toHaveLength(1);
  });

  it('pede o Gerenciador de tarefas ao Canvas mesmo sem Canvas aberto', () => {
    expect(showExecOnCanvas(task)).toBe(false);
    expect(useCanvasCommands.getState().queue.some((command) => command.type === 'orch-task')).toBe(true);
  });
});
