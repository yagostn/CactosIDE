import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Project, Workspace } from '@cactos-ide/shared-types';
import { WorkflowPanel } from './WorkflowPanel';

const { saveWorkflow, saveWorkflowNode } = vi.hoisted(() => ({
  saveWorkflow: vi.fn(async (input: { projectPath: string; workspaceId: string; name: string; mode: 'manual' | 'automatic'; maxAttempts: number }) => ({ id: 'workflow-1', ...input, status: 'draft', createdAt: '', updatedAt: '' })),
  saveWorkflowNode: vi.fn(async (input: Record<string, unknown>) => ({ id: 'node-1', ...input, status: 'pending', attempts: 0, resultJson: null, error: null, createdAt: '', updatedAt: '' })),
}));

vi.mock('../lib/runtime', () => ({
  approveWorkflowStep: vi.fn(),
  cancelWorkflow: vi.fn(),
  isTauriRuntime: false,
  listWorkflowGraph: vi.fn(async () => ({ nodes: [], edges: [], runs: [] })),
  listWorkflows: vi.fn(async () => []),
  pauseWorkflow: vi.fn(),
  runtimeErrorMessage: vi.fn((_error: unknown, fallback: string) => fallback),
  saveWorkflow,
  saveWorkflowEdge: vi.fn(),
  saveWorkflowNode,
  resumeWorkflow: vi.fn(),
  startWorkflow: vi.fn(),
}));

const project: Project = { id: 'project-workflow', name: 'Projeto', path: '/tmp/workflow', createdAt: '', updatedAt: '' };
const workspace: Workspace = { id: 'workspace-1', projectId: project.id, name: 'Principal', layout: '{}', createdAt: '', updatedAt: '' };

describe('WorkflowPanel', () => {
  it('persiste tentativas, condição e configuração estruturada do nó', async () => {
    render(<WorkflowPanel project={project} workspace={workspace} />);

    fireEvent.change(screen.getByLabelText('Tentativas máximas por etapa'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: /Criar fluxo/i }));
    await waitFor(() => expect(screen.getByLabelText('Condição de avanço')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByLabelText('Agente da etapa')).toHaveValue(''));

    fireEvent.change(screen.getByLabelText('Agente da etapa'), { target: { value: 'codex' } });
    fireEvent.change(screen.getByLabelText('Prompt da etapa'), { target: { value: 'Implemente a tarefa.' } });
    fireEvent.change(screen.getByLabelText('Condição de avanço'), { target: { value: 'Somente avançar após testes verdes.' } });
    fireEvent.change(screen.getByLabelText('Critérios de sucesso'), { target: { value: 'Diff revisado e testes executados.' } });
    fireEvent.click(screen.getByRole('button', { name: /Adicionar etapa/i }));

    await waitFor(() => expect(saveWorkflow).toHaveBeenCalledWith(expect.objectContaining({ maxAttempts: 4 })));
    await waitFor(() => expect(saveWorkflowNode).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'codex',
      successCriteria: 'Diff revisado e testes executados.',
      contextJson: JSON.stringify({ advanceCondition: 'Somente avançar após testes verdes.' }),
    })));
  });
});
