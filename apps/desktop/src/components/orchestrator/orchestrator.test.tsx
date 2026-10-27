import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrchAgent, OrchTask, PlanDraft, Snapshot } from '../../lib/orchestrator';
import { DialogHost } from '../shared/dialogs';
import { TooltipProvider } from '../shared/Tooltip';

const backend = vi.hoisted(() => ({ calls: [] as Array<[string, Record<string, unknown> | undefined]>, handlers: {} as Record<string, (args?: Record<string, unknown>) => unknown> }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async (command: string, args?: Record<string, unknown>) => { backend.calls.push([command, args]); const handler = backend.handlers[command]; if (!handler) throw new Error(`comando sem mock: ${command}`); return handler(args); }) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true }));

import { MemoryPanel } from './MemoryPanel';
import { SupervisorPanel } from './SupervisorPanel';
import { TasksPanel } from './TasksPanel';

const agent = (id: string, name: string, extra: Partial<OrchAgent> = {}): OrchAgent => ({
  id, name, installed: true, version: '1.0', orchestrable: true, notes: ['Pausar não é suportado por nenhuma CLI: use Cancelar.'],
  capabilities: { headless: true, structuredEvents: true, resume: true, cancel: true, pause: false, images: 'flag', mcpSession: true, write: true }, ...extra,
});
const AGENTS = [agent('claude', 'Claude Code'), agent('codex', 'Codex'), agent('gemini', 'Gemini CLI', { capabilities: { headless: true, structuredEvents: true, resume: true, cancel: true, pause: false, images: 'none', mcpSession: false, write: false } }), agent('meu', 'Meu agente', { orchestrable: false, notes: ['Sem modo headless verificado pela Cactos: só abre em terminal e não recebe tarefas do orquestrador.'] })];
const task = (id: string, title: string, extra: Partial<OrchTask> = {}): OrchTask => ({
  id, projectPath: '/work/app', title, description: '', kind: 'task', assignee: 'claude', priority: 'medium', status: 'planned', dependsOn: [], files: [], criteria: [{ id: `${id}-c`, text: 'Revisei', kind: 'manual', command: null, state: 'open', evidence: null }], sandbox: 'read-only', isolation: 'none', model: null,
  reviewOf: null, sessionId: null, worktreePath: null, branch: null, baseCheckpoint: null, result: null, error: null, blockedReason: null, approvalId: null, changedFiles: [], conflicts: [], attempts: 0, position: 1,
  createdBy: 'user', createdAt: '2026-10-27T10:00:00Z', updatedAt: '2026-10-27T10:00:00Z', startedAt: null, endedAt: null, ...extra,
});
let snapshot: Snapshot;
const setup = (ui: React.ReactNode) => render(<TooltipProvider><DialogHost />{ui}</TooltipProvider>);
const called = (command: string) => backend.calls.filter(([name]) => name === command);

beforeEach(() => {
  backend.calls.length = 0;
  snapshot = { tasks: [task('t1', 'Criar API', { status: 'running' }), task('t2', 'Criar tela', { dependsOn: ['t1'], status: 'blocked', blockedReason: 'dependência “Criar API” (running)' }), task('t3', 'Testes', { status: 'review', result: 'Pronto!', changedFiles: ['a.txt'] })], events: [], memory: [], teams: [], plans: [], settings: { maxConcurrent: 4, maxPerAgent: 2, autoDispatch: false, autoAssign: false } };
  backend.handlers = {
    orch_agents: () => AGENTS,
    orch_snapshot: () => snapshot,
    orch_task_events: () => [{ id: 'e1', projectPath: '/work/app', taskId: 't3', kind: 'task.review', actor: 'supervisor', message: 'O agente terminou; a conclusão depende dos critérios', data: {}, createdAt: '2026-10-27T10:05:00Z' }],
    orch_report: () => '## Relatório\n3 tarefa(s)',
  };
});

describe('Gerenciador de tarefas', () => {
  it('mostra progresso, lista, Kanban por status e visão de dependências', async () => {
    setup(<TasksPanel projectPath="/work/app" />);
    const list = within(await screen.findByRole('list', { name: 'Tarefas' }));
    expect(list.getByText('Criar API')).toBeInTheDocument();
    expect(list.getByText('depende de Criar API')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Progresso das tarefas' })).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByText(/0\/3 concluídas · 1 em execução/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Kanban' }));
    expect(within(screen.getByRole('region', { name: 'Em execução' })).getByText('Criar API')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Bloqueada' })).getByText('Criar tela')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Em revisão' })).getByText('Testes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Dependências' }));
    const deps = within(screen.getByRole('list', { name: 'Dependências entre tarefas' }));
    expect(deps.getByText('Podem começar')).toBeInTheDocument();
    expect(deps.getByText('Etapa 2')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filtrar tarefas'), { target: { value: 'testes' } });
    expect(deps.queryByText('Criar tela')).not.toBeInTheDocument();
  });

  it('detalhe de tarefa em revisão: texto do agente marcado como não verificado, evidência e ações reais', async () => {
    backend.handlers.orch_task_approve_criterion = () => task('t3', 'Testes', { status: 'review' });
    backend.handlers.orch_task_complete = () => task('t3', 'Testes', { status: 'done' });
    setup(<TasksPanel projectPath="/work/app" />);
    fireEvent.click(await screen.findByRole('button', { name: /Testes/ }));
    const detail = await screen.findByRole('region', { name: 'Detalhes de Testes' });
    expect(within(detail).getByText(/informado pelo agente, não verificado/)).toBeInTheDocument();
    expect(within(detail).getByText('a.txt')).toBeInTheDocument();
    expect(await within(detail).findByText('O agente terminou; a conclusão depende dos critérios')).toBeInTheDocument();
    expect(within(detail).getByText(/Pausar não é suportado/)).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole('button', { name: /Aprovar/ }));
    await waitFor(() => expect(called('orch_task_approve_criterion')[0][1]).toMatchObject({ taskId: 't3', criterionId: 't3-c', met: true }));
    fireEvent.click(within(detail).getByRole('button', { name: /Concluir/ }));
    await waitFor(() => expect(called('orch_task_complete')).toHaveLength(1));
  });

  it('erro do backend (ex.: concluir sem evidência) aparece como texto, sem esconder o motivo', async () => {
    backend.handlers.orch_task_complete = () => { throw new Error('a tarefa ainda não pode ser concluída: critério “Revisei” ainda não foi verificado'); };
    setup(<TasksPanel projectPath="/work/app" />);
    fireEvent.click(await screen.findByRole('button', { name: /Testes/ }));
    fireEvent.click(within(await screen.findByRole('region', { name: 'Detalhes de Testes' })).getByRole('button', { name: /Concluir/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ainda não foi verificado');
  });

  it('cancelar execução pede confirmação e só então chama o backend', async () => {
    backend.handlers.orch_task_cancel = () => task('t1', 'Criar API', { status: 'cancelled' });
    setup(<TasksPanel projectPath="/work/app" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Criar API/ }));
    const detail = await screen.findByRole('region', { name: 'Detalhes de Criar API' });
    expect(within(detail).queryByRole('button', { name: /Iniciar/ })).not.toBeInTheDocument();
    expect(within(detail).queryByLabelText('Reatribuir responsável')).not.toBeInTheDocument();
    fireEvent.click(within(detail).getByRole('button', { name: /Cancelar execução/ }));
    expect(called('orch_task_cancel')).toHaveLength(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar tarefa' }));
    await waitFor(() => expect(called('orch_task_cancel')[0][1]).toEqual({ taskId: 't1' }));
  });

  it('tarefa bloqueada por aprovação de escrita: aprova e inicia com o id da aprovação', async () => {
    snapshot.tasks = [task('t9', 'Editar código', { status: 'blocked', sandbox: 'workspace-write', approvalId: 'approval-7', blockedReason: 'aguardando aprovação de escrita' })];
    backend.handlers.resolve_approval = () => ({});
    backend.handlers.orch_task_start = () => task('t9', 'Editar código', { status: 'running' });
    setup(<TasksPanel projectPath="/work/app" />);
    fireEvent.click(await screen.findByRole('button', { name: /Editar código/ }));
    const detail = await screen.findByRole('region', { name: 'Detalhes de Editar código' });
    expect(within(detail).getByText('escreve no projeto')).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole('button', { name: /Aprovar escrita e iniciar/ }));
    expect(called('resolve_approval')).toHaveLength(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Aprovar e iniciar' }));
    await waitFor(() => expect(called('orch_task_start')[0][1]).toMatchObject({ taskId: 't9', options: { approvalId: 'approval-7' } }));
    expect(called('resolve_approval')[0][1]).toEqual({ approvalId: 'approval-7', decision: 'approved' });
  });

  it('nova tarefa envia critérios com comando, arquivos reivindicados e dependências; Gemini fica em somente leitura', async () => {
    backend.handlers.orch_task_create = (args) => task('n1', String((args?.input as { title: string }).title));
    setup(<TasksPanel projectPath="/work/app" />);
    await screen.findByRole('list', { name: 'Tarefas' });
    fireEvent.click(screen.getByRole('button', { name: /Nova tarefa/ }));
    const form = within(screen.getByRole('form', { name: 'Nova tarefa' }));
    const responsavel = form.getByLabelText('Responsável') as HTMLSelectElement;
    expect([...responsavel.options].map((o) => o.textContent)).toEqual(['Definir depois', 'Claude Code', 'Codex', 'Gemini CLI']);
    fireEvent.change(form.getByLabelText('Título da tarefa'), { target: { value: 'Implementar login' } });
    fireEvent.change(responsavel, { target: { value: 'gemini' } });
    expect(form.getByLabelText('Acesso')).toBeDisabled();
    expect(form.getByText(/Gemini CLI roda só em somente leitura/)).toBeInTheDocument();
    fireEvent.change(responsavel, { target: { value: 'codex' } });
    fireEvent.change(form.getByLabelText('Acesso'), { target: { value: 'workspace-write' } });
    fireEvent.change(form.getByLabelText('Arquivos que a tarefa vai alterar'), { target: { value: 'src/auth/, README.md' } });
    fireEvent.change(form.getByLabelText('Critérios de aceite'), { target: { value: 'Testes passam :: npm test\nRevisei o diff' } });
    fireEvent.click(form.getByLabelText('Criar API'));
    fireEvent.click(form.getByRole('button', { name: /Criar tarefa/ }));
    await waitFor(() => expect(called('orch_task_create')).toHaveLength(1));
    expect(called('orch_task_create')[0][1]).toMatchObject({
      projectPath: '/work/app',
      input: { title: 'Implementar login', assignee: 'codex', sandbox: 'workspace-write', dependsOn: ['t1'], files: ['src/auth/', 'README.md'], criteria: [{ text: 'Testes passam', command: 'npm test' }, { text: 'Revisei o diff', command: null }] },
    });
  });

  it('sem projeto, em SSH ou fora do desktop explica o motivo em vez de falhar', () => {
    const { rerender } = setup(<TasksPanel projectPath={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Abra um projeto');
    rerender(<TooltipProvider><TasksPanel projectPath="ssh://vps/app" unavailableReason="A orquestração ainda não está disponível em projetos SSH." /></TooltipProvider>);
    expect(screen.getByRole('status')).toHaveTextContent('projetos SSH');
    expect(called('orch_snapshot')).toHaveLength(0);
  });
});

describe('Supervisor', () => {
  it('lista os agentes com capacidades reais, avisa que só abre em terminal e que pausar é indisponível', async () => {
    setup(<SupervisorPanel projectPath="/work/app" />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Agentes' }));
    const list = within(screen.getByRole('list', { name: 'Agentes' }));
    const gemini = within(list.getByText('Gemini CLI').closest('li') as HTMLElement);
    expect(gemini.getByText('✗ escrever')).toBeInTheDocument();
    expect(gemini.getByText('✓ cancelar')).toBeInTheDocument();
    expect(gemini.getByText('pausar: indisponível')).toBeInTheDocument();
    const custom = within(list.getByText('Meu agente').closest('li') as HTMLElement);
    expect(custom.getByText('só terminal')).toBeInTheDocument();
    expect(custom.getByText(/só abre em terminal/)).toBeInTheDocument();
    expect(list.getByText('Claude Code').closest('li')).toHaveTextContent('Executando: Criar API');
  });

  it('pede um plano ao agente escolhido; o rascunho é editável e só vira tarefas quando você aceita', async () => {
    const draft: PlanDraft = { tasks: [
      { key: 'api', title: 'Criar API', description: 'endpoints', dependsOn: [], files: [], criteria: [{ text: 'Testes', command: 'npm test' }], priority: 'high', sandbox: 'workspace-write', roleHint: 'backend' },
      { key: 'ui', title: 'Criar tela', description: '', dependsOn: ['api'], files: [], criteria: [], priority: 'medium', sandbox: 'read-only', roleHint: null },
    ], warnings: ['comando de verificação descartado'] };
    snapshot.plans = [{ id: 'p1', projectPath: '/work/app', goal: 'Construir checkout', agentId: 'gemini', sessionId: 's', status: 'ready', draft, error: null, createdAt: '2026-10-27T10:00:00Z' }];
    backend.handlers.orch_plan_start = () => snapshot.plans[0];
    backend.handlers.orch_plan_commit = () => [];
    setup(<SupervisorPanel projectPath="/work/app" />);
    const planner = (await screen.findByLabelText('Agente planejador')) as HTMLSelectElement;
    expect([...planner.options].map((o) => o.textContent)).toEqual(['Claude Code', 'Codex', 'Gemini CLI']);
    fireEvent.change(screen.getByLabelText('Objetivo'), { target: { value: 'Construir checkout' } });
    fireEvent.change(planner, { target: { value: 'gemini' } });
    fireEvent.click(screen.getByRole('button', { name: /Pedir plano/ }));
    await waitFor(() => expect(called('orch_plan_start')[0][1]).toEqual({ projectPath: '/work/app', goal: 'Construir checkout', agentId: 'gemini' }));
    expect(screen.getByText('comando de verificação descartado')).toBeInTheDocument();
    const rows = within(screen.getByRole('list', { name: 'Tarefas propostas' }));
    expect(rows.getByText('backend')).toBeInTheDocument();
    const writer = rows.getByLabelText('Responsável de Criar API') as HTMLSelectElement;
    expect([...writer.options].map((o) => o.textContent)).toEqual(['Responsável: definir depois', 'Claude Code', 'Codex']);
    fireEvent.change(writer, { target: { value: 'codex' } });
    fireEvent.change(rows.getByLabelText('Isolamento de Criar tela'), { target: { value: 'worktree' } });
    fireEvent.click(rows.getByLabelText('Incluir Criar tela'));
    expect(called('orch_plan_commit')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /Criar 1 tarefa/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Criar tarefas' }));
    await waitFor(() => expect(called('orch_plan_commit')).toHaveLength(1));
    const sent = called('orch_plan_commit')[0][1] as { planId: string; tasks: Array<Record<string, unknown>> };
    expect(sent.tasks).toHaveLength(1);
    expect(sent.tasks[0]).toMatchObject({ key: 'api', assignee: 'codex', sandbox: 'workspace-write', dependsOn: [] });
  });

  it('equipes: o mesmo agente pode ter responsabilidades diferentes e nada é fixo', async () => {
    snapshot.teams = [{ id: 'tm1', name: 'Full stack', description: '', members: [{ agentId: 'claude', role: 'Backend' }] }];
    backend.handlers.orch_team_save = (args) => (args?.team as object);
    setup(<SupervisorPanel projectPath="/work/app" />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Equipes' }));
    expect(screen.getByText(/Nenhum agente tem função fixa/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Editar/ }));
    const form = within(screen.getByRole('form', { name: 'Editar equipe' }));
    fireEvent.click(form.getByRole('button', { name: /Integrante/ }));
    fireEvent.change(form.getByLabelText('Agente 2'), { target: { value: 'claude' } });
    fireEvent.change(form.getByLabelText('Responsabilidade 2'), { target: { value: 'Revisão de segurança' } });
    fireEvent.click(form.getByRole('button', { name: 'Salvar equipe' }));
    await waitFor(() => expect(called('orch_team_save')).toHaveLength(1));
    expect(called('orch_team_save')[0][1]).toMatchObject({ team: { id: 'tm1', members: [{ agentId: 'claude', role: 'Backend' }, { agentId: 'claude', role: 'Revisão de segurança' }] } });
  });

  it('opções: sem teto fixo de três; limites e despacho automático são salvos', async () => {
    backend.handlers.orch_settings_set = (args) => args?.settings;
    setup(<SupervisorPanel projectPath="/work/app" />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Opções' }));
    expect(screen.getByText(/não existe teto fixo de três agentes/)).toBeInTheDocument();
    const limit = screen.getByLabelText('Sessões simultâneas');
    fireEvent.change(limit, { target: { value: '8' } });
    fireEvent.blur(limit);
    await waitFor(() => expect(called('orch_settings_set')[0][1]).toMatchObject({ projectPath: '/work/app', settings: { maxConcurrent: 8, maxPerAgent: 2, autoDispatch: false } }));
    fireEvent.click(screen.getByRole('switch', { name: 'Despacho automático' }));
    await waitFor(() => expect(called('orch_settings_set').at(-1)?.[1]).toMatchObject({ settings: { autoDispatch: true } }));
  });

  it('atividade e relatório mostram os dados reais do backend', async () => {
    snapshot.events = [{ id: 'e1', projectPath: '/work/app', taskId: 't1', kind: 'conflict.risk', actor: 'supervisor', message: 'Início recusado: arquivos em comum', data: {}, createdAt: '2026-10-27T10:00:00Z' }];
    setup(<SupervisorPanel projectPath="/work/app" />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Atividade' }));
    const log = within(screen.getByRole('list', { name: 'Atividade do projeto' }));
    expect(log.getByText('Risco de conflito')).toBeInTheDocument();
    expect(log.getByText('Início recusado: arquivos em comum')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Relatório' }));
    expect(await screen.findByLabelText('Relatório consolidado')).toHaveTextContent('3 tarefa(s)');
  });
});

describe('Memória compartilhada', () => {
  it('salva nova versão ao editar, mostra versões e arquiva com confirmação', async () => {
    snapshot.memory = [{ id: 'm2', key: 'mem-1', kind: 'decision', title: 'Banco de dados', content: 'usar postgres', tags: ['db'], taskId: null, author: 'codex', version: 2, pinned: true, createdAt: '2026-10-27T10:00:00Z' }];
    backend.handlers.orch_memory_save = () => snapshot.memory[0];
    backend.handlers.orch_memory_history = () => [snapshot.memory[0], { ...snapshot.memory[0], id: 'm1', version: 1, content: 'usar sqlite' }];
    backend.handlers.orch_memory_archive = () => undefined;
    setup(<MemoryPanel projectPath="/work/app" />);
    const list = within(await screen.findByRole('list', { name: 'Memória do projeto' }));
    expect(list.getByText(/v2 · Codex/)).toBeInTheDocument();
    fireEvent.click(list.getByRole('button', { name: /Versões/ }));
    expect(await screen.findByText('usar sqlite')).toBeInTheDocument();
    fireEvent.click(list.getByRole('button', { name: 'Editar' }));
    fireEvent.change(screen.getByLabelText('Conteúdo da memória'), { target: { value: 'usar postgres 16' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar nova versão' }));
    await waitFor(() => expect(called('orch_memory_save')[0][1]).toMatchObject({ projectPath: '/work/app', input: { key: 'mem-1', kind: 'decision', content: 'usar postgres 16', pinned: true, tags: ['db'] } }));
    fireEvent.click(within(await screen.findByRole('list', { name: 'Memória do projeto' })).getByRole('button', { name: /Arquivar/ }));
    expect(called('orch_memory_archive')).toHaveLength(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Arquivar' }));
    await waitFor(() => expect(called('orch_memory_archive')[0][1]).toEqual({ projectPath: '/work/app', key: 'mem-1' }));
  });
});
