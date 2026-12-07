import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIdeStore } from '../stores/ide-store';
import { useWorkspaceTabs } from '../stores/workspace-tabs-store';
import { openInstallTerminal, SHOW_WORKSPACE_EVENT } from './open-agent-tab';

describe('abertura explícita do terminal de instalação de agentes', () => {
  beforeEach(() => {
    localStorage.clear();
    useWorkspaceTabs.getState().reset();
    useIdeStore.getState().setActiveWorkspace(null);
    useIdeStore.getState().setActiveProject({ id: 'project-1', path: '/tmp/project' } as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['Cline CLI', 'npm install -g cline'],
    ['Mistral Vibe', 'uv tool install --python 3.14 mistral-vibe'],
  ])('%s abre/foca uma aba Terminal e deixa o comando digitado para confirmação', (name, command) => {
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    expect(openInstallTerminal(name, command)).toBeNull();

    const { tabs, activeTabId } = useWorkspaceTabs.getState();
    const tab = tabs.find((item) => item.id === activeTabId);
    expect(tab).toMatchObject({
      kind: 'terminal',
      projectId: 'project-1',
      title: `Instalar ${name}`,
      prefill: command,
    });
    expect(tab).not.toHaveProperty('launch', true);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: SHOW_WORKSPACE_EVENT }));
    dispatch.mockRestore();
  });

  it('não abre terminal sem projeto local ou para projeto SSH', () => {
    useIdeStore.getState().setActiveProject(null);
    expect(openInstallTerminal('Cline CLI', 'npm install -g cline')).toMatch(/projeto local/);
    expect(useWorkspaceTabs.getState().tabs).toHaveLength(0);

    useIdeStore.getState().setActiveProject({ id: 'remote', path: 'ssh://ssh-1/home/project' } as never);
    expect(openInstallTerminal('Mistral Vibe', 'uv tool install --python 3.14 mistral-vibe')).toMatch(/projeto local/);
    expect(useWorkspaceTabs.getState().tabs).toHaveLength(0);
  });
});
