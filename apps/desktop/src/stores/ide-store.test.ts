import { beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '@workflow-ide/shared-types';
import { useIdeStore } from './ide-store';

const project: Project = {
  id: 'project-1',
  name: 'Workspace de teste',
  path: '/tmp/workspace-ide-test',
  createdAt: '2026-10-22T00:00:00Z',
  updatedAt: '2026-10-22T00:00:00Z',
};

describe('ide-store', () => {
  beforeEach(() => {
    useIdeStore.setState({ projects: [], activeProject: null, activeWorkspace: null, commandPaletteOpen: false });
  });

  it('mantém a seleção do projeto ativo', () => {
    useIdeStore.getState().setProjects([project]);
    useIdeStore.getState().setActiveProject(project);

    expect(useIdeStore.getState().activeProject).toEqual(project);
    expect(useIdeStore.getState().projects).toHaveLength(1);
  });

  it('alterna a command palette sem alterar o projeto', () => {
    useIdeStore.getState().setActiveProject(project);
    useIdeStore.getState().setCommandPaletteOpen(true);

    expect(useIdeStore.getState().commandPaletteOpen).toBe(true);
    expect(useIdeStore.getState().activeProject?.id).toBe('project-1');
  });
});
