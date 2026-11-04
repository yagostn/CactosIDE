import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentStatus } from '../status-bar/status-model';
import { AgentUsagePanel } from './AgentUsagePanel';

const mocks = vi.hoisted(() => ({ useAgentStatuses: vi.fn(), refresh: vi.fn(), useAgentAuth: vi.fn(), recheck: vi.fn() }));
vi.mock('./use-agent-auth', () => ({ useAgentAuth: mocks.useAgentAuth }));
vi.mock('../status-bar/use-agent-statuses', () => ({ useAgentStatuses: mocks.useAgentStatuses }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));

const status = (id: string, quota: AgentStatus['quota'], extra: Partial<AgentStatus> = {}): AgentStatus => ({
  id, provider: id, name: id === 'codex' ? 'Codex' : id === 'claude' ? 'Claude Code' : id, shortName: id, installed: true, version: '1.0', runningSessions: id === 'codex' ? 1 : 0, quota, ...extra,
});

describe('AgentUsagePanel', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.refresh.mockClear();
    mocks.recheck.mockClear();
    mocks.useAgentAuth.mockReturnValue({ auth: {}, recheck: mocks.recheck });
    mocks.useAgentStatuses.mockReturnValue({
      statuses: [status('codex', { windows: [{ label: '5h', usedPercent: 30, resetsAt: null }], source: 'Sessões locais', fetchedAt: '' }), status('claude', null)],
      loading: false,
      error: null,
      checkedAt: Date.now(),
      refresh: mocks.refresh,
    });
  });

  it('mostra uso real com janela e percentual, sem inventar cota para outro agente', () => {
    render(<AgentUsagePanel project={null} sessions={[]} onOpenSettings={vi.fn()} />);
    expect(screen.getByRole('progressbar', { name: 'Codex: 5h' })).toHaveAttribute('aria-valuenow', '30');
    expect(screen.getByText('5h: 30% usado')).toBeInTheDocument();
    expect(screen.getByText('Consumo desativado')).toBeInTheDocument();
    expect(screen.getByText('Atividade e consumo em tempo real')).toBeInTheDocument();
    expect(screen.getByText('Em execução — Cactos IDE')).toBeInTheDocument();
    // O cartão compacto não repete detalhes: disponibilidade, fonte e versão só aparecem ao expandir.
    expect(screen.queryByText('70% disponível')).not.toBeInTheDocument();
    expect(screen.queryByText(/Fonte:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Monitoramento ativo')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Codex/ }));
    expect(screen.getByText('70% disponível')).toBeInTheDocument();
    expect(screen.getByText(/Fonte: Sessões locais/)).toBeInTheDocument();
  });

  it('oferece autorização explícita para consultar o consumo do Claude', () => {
    render(<AgentUsagePanel project={null} sessions={[]} onOpenSettings={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Claude Code/ }));
    expect(screen.getByText(/credencial local da CLI/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Ativar consumo' })[0]);
    expect(JSON.parse(localStorage.getItem('cactos-ide.usage-consent.v1')!)).toMatchObject({ claude: true });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Desativar consumo' }));
    expect(JSON.parse(localStorage.getItem('cactos-ide.usage-consent.v1')!)).not.toHaveProperty('claude');
  });

  it('cadastra um agente personalizado sem executar o comando', () => {
    mocks.useAgentStatuses.mockReturnValue({ statuses: [], loading: false, error: null, checkedAt: null, refresh: mocks.refresh });
    render(<AgentUsagePanel project={null} sessions={[]} onOpenSettings={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar agente' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome do agente' }), { target: { value: 'Meu CLI' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Comando executável' }), { target: { value: 'meu-cli' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Adicionar agente' }).at(-1)!);
    const saved = JSON.parse(localStorage.getItem('cactos-ide.agent-settings.v1')!);
    expect(saved.hosts.local.custom[0]).toMatchObject({ name: 'Meu CLI', executable: 'meu-cli' });
    expect(screen.getByText('Meu CLI')).toBeInTheDocument();
    expect(screen.getByText('Não instalado')).toBeInTheDocument();
  });

  it('renderiza 20 agentes sem preencher consumo ausente', () => {
    const statuses = Array.from({ length: 20 }, (_, index) => status(`agent-${index}`, null, { name: `Agente ${index}`, runningSessions: 0, provider: 'teste' }));
    mocks.useAgentStatuses.mockReturnValue({ statuses, loading: false, error: null, checkedAt: Date.now(), refresh: mocks.refresh });
    render(<AgentUsagePanel project={null} sessions={[]} onOpenSettings={vi.fn()} />);
    const list = screen.getByText('Agente 0').closest('article')!.parentElement!;
    expect(within(list).getAllByRole('article')).toHaveLength(20);
    expect(screen.getAllByText('Consumo indisponível')).toHaveLength(20);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByText('20 detectados')).toBeInTheDocument();
  });

  it('resume detectados, em execução e com consumo e esconde metadados no cartão compacto', () => {
    render(<AgentUsagePanel project={null} sessions={[]} onOpenSettings={vi.fn()} />);
    expect(screen.getByText('2 detectados')).toBeInTheDocument();
    expect(screen.getByText('1 em execução')).toBeInTheDocument();
    expect(screen.getByText('1 com consumo')).toBeInTheDocument();
    expect(screen.queryByText('v1.0')).not.toBeInTheDocument();
    expect(screen.queryByText('Versão')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Codex/ }));
    expect(screen.getByText('Versão')).toBeInTheDocument();
  });

  it('mantém só um cartão expandido por vez', () => {
    render(<AgentUsagePanel project={null} sessions={[]} onOpenSettings={vi.fn()} />);
    const codex = screen.getByRole('button', { name: /Codex/ });
    const claude = screen.getByRole('button', { name: /Claude Code/ });
    fireEvent.click(codex);
    expect(codex).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(claude);
    expect(codex).toHaveAttribute('aria-expanded', 'false');
    expect(claude).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(claude);
    expect(claude).toHaveAttribute('aria-expanded', 'false');
  });

  it('login não confirmado vira "Autenticação necessária"; consumo desatualizado mantém o último valor com o horário', () => {
    mocks.useAgentAuth.mockReturnValue({ auth: { claude: 'not-confirmed' }, recheck: mocks.recheck });
    const old = new Date(Date.now() - 3 * 3_600_000).toISOString();
    mocks.useAgentStatuses.mockReturnValue({
      statuses: [status('claude', null), status('codex', { windows: [{ label: '5h', usedPercent: 95, resetsAt: null }, { label: 'sem', usedPercent: 47, resetsAt: null }], source: 'Sessões locais', fetchedAt: old }, { runningSessions: 0 })],
      loading: false, error: null, checkedAt: Date.now(), refresh: mocks.refresh,
    });
    render(<AgentUsagePanel project={null} sessions={[]} onOpenSettings={vi.fn()} />);
    expect(screen.getByText('Autenticação necessária')).toBeInTheDocument();
    expect(screen.getByText(/5h: 95% usado · Semanal: 47% usado/)).toBeInTheDocument();
    expect(screen.getByText(/desatualizado/)).toBeInTheDocument();
    const bars = screen.getAllByRole('progressbar');
    expect(bars.map((bar) => bar.getAttribute('data-tone'))).toEqual(['limit', 'low']);
    expect(bars.every((bar) => bar.hasAttribute('data-stale'))).toBe(true);
  });

  it('atualizar também refaz a verificação de login', () => {
    render(<AgentUsagePanel project={null} sessions={[]} onOpenSettings={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar agentes' }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.recheck).toHaveBeenCalledOnce();
  });

  it('não atribui sessão de outro workspace ao projeto atual', () => {
    mocks.useAgentStatuses.mockReturnValue({
      statuses: [status('codex', null, { runningSessions: 1, quota: null })],
      loading: false, error: null, checkedAt: Date.now(), refresh: mocks.refresh,
    });
    render(<AgentUsagePanel project={{ id: 'p', name: 'A', path: '/work/a', createdAt: '', updatedAt: '' }} sessions={[{ id: 's', agentId: 'codex', projectPath: '/work/b', cwd: '/work/b', externalSessionId: null, status: 'running', sandbox: 'read-only', createdAt: '', startedAt: new Date().toISOString(), endedAt: null }]} onOpenSettings={vi.fn()} />);
    expect(screen.getByText('Em execução — Outro workspace')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Codex/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Atividade' }));
    expect(screen.getAllByText(/Outro workspace/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Encerrar' })).not.toBeInTheDocument();
  });
});
