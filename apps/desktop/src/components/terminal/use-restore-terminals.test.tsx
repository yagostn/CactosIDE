import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, Workspace } from '@cactos-ide/shared-types';
import type { TerminalRecord } from '../../lib/runtime';
import { useWorkspaceTabs, type WorkspaceTab } from '../../stores/workspace-tabs-store';
import { missingSessions, useRestoreTerminals } from './use-restore-terminals';

const mocks = vi.hoisted(() => ({ listTerminals: vi.fn() }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, listTerminals: mocks.listTerminals }));

const record = (id: string, status = 'running'): TerminalRecord => ({ id, projectPath: '/p', workspaceId: 'w', cwd: '/p', shell: '/bin/zsh', status, exitCode: null, createdAt: '', endedAt: null } as unknown as TerminalRecord);
const project = { id: 'p-restore', name: 'Proj', path: '/work/proj', createdAt: '', updatedAt: '' } as Project;
const workspace = { id: 'w-restore', projectId: project.id, name: 'Principal', layout: '{}', createdAt: '', updatedAt: '' } as Workspace;

describe('restauração de terminais em execução (regressão do ConsoleWorkspace)', () => {
  beforeEach(() => {
    localStorage.clear();
    useWorkspaceTabs.getState().reset();
    mocks.listTerminals.mockReset();
  });

  it('só considera sessões vivas que nenhuma aba conhece e limita a 6', () => {
    const tabs: WorkspaceTab[] = [{ id: 't', kind: 'terminal', projectId: 'p', workspaceId: null, title: 'x', sessionId: 'known' }];
    const records = [record('known'), record('dead', 'exited'), ...Array.from({ length: 8 }, (_, index) => record(`s${index}`))];
    expect(missingSessions(records, tabs).map((item) => item.id)).toEqual(['s0', 's1', 's2', 's3', 's4', 's5']);
  });

  it('reabre sessões vivas como abas sem ativá-las e sem duplicar ao remontar', async () => {
    mocks.listTerminals.mockResolvedValue([record('live-1'), record('exited-1', 'exited')]);
    const view = renderHook(() => useRestoreTerminals(project, workspace));
    await waitFor(() => expect(useWorkspaceTabs.getState().tabs).toHaveLength(1));
    const [tab] = useWorkspaceTabs.getState().tabs;
    expect(tab).toMatchObject({ kind: 'terminal', sessionId: 'live-1', projectId: project.id, workspaceId: workspace.id });
    expect(tab.title).toContain('zsh');
    expect(useWorkspaceTabs.getState().activeTabId).toBeNull();
    view.unmount();
    renderHook(() => useRestoreTerminals(project, workspace));
    await waitFor(() => expect(mocks.listTerminals).toHaveBeenCalledTimes(2));
    expect(useWorkspaceTabs.getState().tabs).toHaveLength(1);
  });
});
