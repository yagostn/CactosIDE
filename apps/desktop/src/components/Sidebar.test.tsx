import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Project, Workspace } from '@cactos-ide/shared-types';
import { Sidebar } from './Sidebar';

const project: Project = { id: 'project-1', name: 'Projeto Alpha', path: '/tmp/alpha', createdAt: '', updatedAt: '' };
const workspace: Workspace = { id: 'workspace-1', projectId: project.id, name: 'Principal', layout: 'default', createdAt: '', updatedAt: '' };

function renderSidebar(overrides: Partial<ComponentProps<typeof Sidebar>> = {}) {
  return render(
    <Sidebar
      collapsed={false}
      onToggle={vi.fn()}
      viewMode="canvas"
      onGoHome={vi.fn()}
      onOpenTasks={vi.fn()}
      projects={[project]}
      activeProject={project}
      onProjectSelect={vi.fn()}
      workspacesByProject={{ [project.id]: [workspace] }}
      activeWorkspace={workspace}
      onWorkspaceSelect={vi.fn()}
      onCreateWorkspace={vi.fn()}
      onOpenNewProject={vi.fn()}
      onOpenCommandPalette={vi.fn()}
      onOpenSettings={vi.fn()}
      agentSessions={[]}
      terminalCount={0}
      onOpenAgents={vi.fn()}
      onOpenTerminal={vi.fn()}
      {...overrides}
    />,
  );
}

describe('Sidebar', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('expande e recolhe projetos sem remover o workspace', () => {
    renderSidebar();

    expect(screen.getByText('Principal')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Recolher Projeto Alpha' }));
    expect(screen.queryByText('Principal')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expandir Projeto Alpha' }));
    expect(screen.getByText('Principal')).toBeInTheDocument();
  });

  it('seleciona o workspace real dentro do projeto', () => {
    const onWorkspaceSelect = vi.fn();
    renderSidebar({ onWorkspaceSelect });

    fireEvent.click(screen.getByRole('button', { name: 'Abrir Principal' }));
    expect(onWorkspaceSelect).toHaveBeenCalledWith(workspace, project);
  });

  it('mantém estado vazio compacto para projeto sem workspace', () => {
    const emptyProject = { ...project, id: 'project-empty', name: 'Projeto vazio' };
    const onCreateWorkspace = vi.fn();
    renderSidebar({ projects: [emptyProject], activeProject: emptyProject, workspacesByProject: {}, onCreateWorkspace });

    expect(screen.getByText('Sem workspace')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Criar/ }));
    expect(onCreateWorkspace).toHaveBeenCalledWith(emptyProject);
  });
});
