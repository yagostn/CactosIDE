import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlowRecord, FlowRun, FlowTemplate } from '../../lib/flows';

const state = vi.hoisted(() => ({
  list: [] as unknown[],
  templates: [] as unknown[],
  runs: [] as unknown[],
}));
const api = vi.hoisted(() => ({
  fromTemplate: vi.fn(),
  save: vi.fn(),
  start: vi.fn(),
  decide: vi.fn(),
  cancel: vi.fn(),
  duplicate: vi.fn(),
  remove: vi.fn(),
  exportText: vi.fn(),
  importText: vi.fn(),
}));
vi.mock('../../lib/flows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/flows')>()),
  flows: api,
  useFlows: () => ({
    list: state.list,
    templates: state.templates,
    runs: state.runs,
    error: '',
    refresh: vi.fn(),
    act: async (job: () => Promise<unknown>) => job(),
  }),
}));
vi.mock('../../lib/orchestrator', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/orchestrator')>()),
  orch: { taskEvents: vi.fn(async () => []) },
}));

import { FlowBuilder } from './FlowBuilder';

const node = (id: string, kind: string, title: string, extra = {}) => ({
  id,
  kind,
  title,
  prompt: kind === 'agent' ? 'faça' : '',
  x: 0,
  y: 0,
  ...extra,
});
const template: FlowTemplate = {
  key: 'code-review',
  name: 'Code Review',
  description: 'Análise → revisão',
  definition: {
    nodes: [node('a', 'agent', 'Análise') as never, node('r', 'result', 'Relatório') as never],
    edges: [{ from: 'a', to: 'r' }],
  },
};
const record: FlowRecord = {
  id: 'f1',
  tenantId: 'personal',
  name: 'Meu fluxo',
  description: '',
  definition: template.definition,
  templateKey: 'code-review',
  version: 2,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const run = (status: FlowRun['status'], nodes: FlowRun['nodes']): FlowRun => ({
  id: 'run1',
  flowId: 'f1',
  flowName: 'Meu fluxo',
  tenantId: 'personal',
  projectPath: '/p',
  status,
  definition: {
    nodes: [node('a', 'agent', 'Análise') as never, node('ok', 'approval', 'Liberar integração') as never],
    edges: [{ from: 'a', to: 'ok' }],
  },
  error: null,
  createdAt: '2026-01-01T00:00:00Z',
  endedAt: null,
  nodes,
});

beforeEach(() => {
  vi.clearAllMocks();
  state.list = [record];
  state.templates = [template];
  state.runs = [];
});

describe('FlowBuilder', () => {
  it('lista fluxos e templates e abre o editor a partir de um template real do backend', async () => {
    api.fromTemplate.mockResolvedValue(record);
    render(<FlowBuilder projectPath="/p" agents={[]} />);
    expect(screen.getByText('Meu fluxo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }));
    await waitFor(() => expect(api.fromTemplate).toHaveBeenCalledWith('code-review'));
    expect(await screen.findByLabelText('Editor de fluxo')).toBeInTheDocument();
    expect(screen.getByText('Fluxo válido.')).toBeInTheDocument();
    expect(screen.getByTestId('fb-node-a')).toBeInTheDocument();
  });

  it('um fluxo novo e vazio não pode ser salvo nem executado até ficar válido', async () => {
    render(<FlowBuilder projectPath="/p" agents={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Novo fluxo/ }));
    expect(await screen.findByText(/Adicione ao menos um nó/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Salvar/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Executar/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Agente/ }));
    await waitFor(() => expect(screen.getByText(/precisa de um prompt/)).toBeInTheDocument());
  });

  it('executar salva e inicia no projeto, e a execução mostra aprovação pendente com decisão real', async () => {
    api.save.mockResolvedValue(record);
    const waiting = run('running', [
      {
        nodeId: 'a',
        status: 'done',
        taskId: 't1',
        outcome: null,
        result: 'feito',
        error: null,
        startedAt: null,
        endedAt: null,
      },
      {
        nodeId: 'ok',
        status: 'waiting_approval',
        taskId: null,
        outcome: null,
        result: null,
        error: null,
        startedAt: null,
        endedAt: null,
      },
    ]);
    api.start.mockResolvedValue(waiting);
    state.runs = [waiting];
    render(<FlowBuilder projectPath="/p" agents={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    fireEvent.click(await screen.findByRole('button', { name: /Executar/ }));
    await waitFor(() => expect(api.start).toHaveBeenCalledWith('f1', '/p'));
    expect(await screen.findByLabelText('Execução do fluxo')).toBeInTheDocument();
    expect(screen.getByText('Em execução')).toBeInTheDocument();
    api.decide.mockResolvedValue(waiting);
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar' }));
    await waitFor(() => expect(api.decide).toHaveBeenCalledWith('run1', 'ok', true));
    fireEvent.click(screen.getByRole('button', { name: 'Rejeitar' }));
    await waitFor(() => expect(api.decide).toHaveBeenCalledWith('run1', 'ok', false));
    fireEvent.click(screen.getByRole('button', { name: /Cancelar/ }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('run1'));
  });

  it('histórico abre uma execução concluída e permite executar novamente', async () => {
    state.runs = [
      run('completed', [
        {
          nodeId: 'a',
          status: 'done',
          taskId: 't1',
          outcome: null,
          result: 'ok',
          error: null,
          startedAt: null,
          endedAt: null,
        },
        {
          nodeId: 'ok',
          status: 'done',
          taskId: null,
          outcome: 'true',
          result: 'aprovado',
          error: null,
          startedAt: null,
          endedAt: null,
        },
      ]),
    ];
    api.start.mockResolvedValue(state.runs[0]);
    render(<FlowBuilder projectPath="/p" agents={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    expect(await screen.findByText('Concluída')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Executar novamente/ }));
    await waitFor(() => expect(api.start).toHaveBeenCalledWith('f1', '/p'));
  });
});
