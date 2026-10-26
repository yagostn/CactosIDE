import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { HomeView } from './HomeView';

const project: Project = { id: 'project-home', name: 'Projeto real', path: '/tmp/projeto-real', createdAt: '', updatedAt: '' };

describe('HomeView', () => {
  it('não apresenta atividade, agentes ou workspace que não existam', () => {
    render(
      <HomeView
        projects={[project]}
        workspaces={[]}
        activeProject={project}
        onSelectWorkspace={vi.fn()}
        onOpenNewProject={vi.fn()}
        onApplyTemplate={vi.fn()}
      />,
    );

    expect(screen.getByText('Nenhum workspace criado.')).toBeInTheDocument();
    expect(screen.getByText('A atividade aparecerá aqui após sessões reais de agentes ou operações do workspace.')).toBeInTheDocument();
    expect(screen.queryByText('4 agentes')).not.toBeInTheDocument();
    expect(screen.queryByText('Sistema Financeiro')).not.toBeInTheDocument();
  });
});
