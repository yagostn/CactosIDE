import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STARTUP_STORAGE_KEY, defaultStartupState } from '../startup-state';
import { useStartupStore } from '../startup-store';
import { FirstRunFlow } from './FirstRunFlow';

const mocks = vi.hoisted(() => ({
  scanEnvironment: vi.fn(),
  setAgentEnabled: vi.fn(),
  addManualAgent: vi.fn(),
  readGitSetup: vi.fn(),
  readGithubLogin: vi.fn(),
  detectAgentsProgressively: vi.fn(),
  loadTaskHub: vi.fn(),
}));
vi.mock('../setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../setup-service')>()), ...mocks }));
vi.mock('../../lib/app-links', () => ({ openAppLink: vi.fn(), LEGAL_LINKS: { terms: 'https://cactos.test/termos', privacy: null } }));

const env = {
  environmentKey: 'local',
  os: 'macos',
  architecture: 'aarch64',
  shell: '/bin/zsh',
  git: null,
  gh: null,
  agents: [
    { id: 'claude', name: 'Claude Code', path: '/usr/local/bin/claude', version: '2.1.0', detected: true, status: 'detected', compatibility: 'headless' },
    { id: 'codex', name: 'Codex', path: null, version: null, detected: false, status: 'detected', compatibility: 'headless' },
  ],
};
const stored = () => JSON.parse(localStorage.getItem(STARTUP_STORAGE_KEY) ?? '{}');

function acceptConsent() {
  fireEvent.click(screen.getByLabelText(/Termos de Uso/).closest('label')!.querySelector('input')!);
  fireEvent.click(screen.getByLabelText(/Política de Privacidade/).closest('label')!.querySelector('input')!);
}

describe('FirstRunFlow (5 etapas antes do login)', () => {
  beforeEach(() => {
    localStorage.clear();
    useStartupStore.setState({ ...defaultStartupState(), reviewing: false });
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.scanEnvironment.mockResolvedValue(env);
    mocks.setAgentEnabled.mockResolvedValue(undefined);
    mocks.addManualAgent.mockResolvedValue(undefined);
    mocks.readGitSetup.mockResolvedValue({ gitInstalled: true, gitVersion: 'git version 2.50.0', userName: 'QA', userEmail: 'qa@test.invalid', ghInstalled: true, ghAuthenticated: false });
    mocks.detectAgentsProgressively.mockImplementation(async (ids: string[], onResult: (probe: unknown) => void) => {
      for (const id of ids) {
        const found = env.agents.find((agent) => agent.id === id);
        onResult({ agent: found ?? { id, name: id, path: null, version: null, detected: false, status: 'detected', compatibility: 'unavailable' }, elapsedMs: 3, cached: false });
      }
      return { firstMs: 3, totalMs: 20 };
    });
    mocks.loadTaskHub.mockResolvedValue(null);
  });

  it('exige o aceite para continuar, mostra n de 5 e persiste o passo atual', async () => {
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(screen.getByRole('progressbar', { name: 'Etapa 1 de 5' })).toBeInTheDocument();
    const next = screen.getByRole('button', { name: /Continuar/ });
    expect(next).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Pular por enquanto' })).not.toBeInTheDocument();
    await screen.findByText(/macos · aarch64/);
    acceptConsent();
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(await screen.findByRole('heading', { name: 'Seus agentes de IA' })).toBeInTheDocument();
    expect(stored().onboarding.step).toBe(1);
    expect(stored().onboarding.choices.consentAcceptedAt).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Voltar/ }));
    expect(await screen.findByRole('heading', { name: 'Bem-vindo ao Cactos IDE' })).toBeInTheDocument();
  });

  it('agentes: detectado ≠ autenticado, habilita só por escolha e permite informar caminho manual', async () => {
    useStartupStore.setState({ onboarding: { ...defaultStartupState().onboarding, step: 1 } });
    render(<FirstRunFlow onFinished={vi.fn()} />);
    const claude = await screen.findByRole('switch', { name: 'Habilitar Claude Code' });
    expect(screen.getAllByText('Autenticação não verificada')).toHaveLength(1);
    expect(screen.getByRole('switch', { name: 'Habilitar Codex CLI' })).toBeDisabled();
    expect(screen.getAllByText('Não instalado').length).toBeGreaterThan(0);
    fireEvent.click(claude);
    await waitFor(() => expect(mocks.setAgentEnabled).toHaveBeenCalledWith('local', 'claude', true));
    expect(claude).toHaveAttribute('aria-checked', 'true');
    expect(mocks.detectAgentsProgressively).toHaveBeenCalledTimes(1);
    fireEvent.click(within(screen.getByText('Codex CLI').closest('li')!).getByRole('button', { name: 'Informar caminho' }));
    fireEvent.change(screen.getByLabelText('Caminho do executável de Codex CLI'), { target: { value: '/opt/codex' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(mocks.addManualAgent).toHaveBeenCalledWith('local', 'codex', '/opt/codex'));
    expect(screen.getByRole('button', { name: 'Pular por enquanto' })).toBeInTheDocument();
  });

  it('mostra erro recuperável quando a detecção falha', async () => {
    mocks.detectAgentsProgressively.mockRejectedValueOnce(new Error('sem permissão'));
    useStartupStore.setState({ onboarding: { ...defaultStartupState().onboarding, step: 1 } });
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('sem permissão');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Detectar novamente' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Detectar novamente' }));
    expect(await screen.findByRole('switch', { name: 'Habilitar Claude Code' })).toBeInTheDocument();
  });

  it('Git/GitHub: "usar existente" só com gh autenticado e o login só é lido após a escolha', async () => {
    useStartupStore.setState({ onboarding: { ...defaultStartupState().onboarding, step: 2 } });
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(await screen.findByText('git version 2.50.0')).toBeInTheDocument();
    const existing = screen.getByRole('radio', { name: /Usar configuração existente/ });
    expect(existing).toBeDisabled();
    expect(mocks.readGithubLogin).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /Conectar GitHub/ }));
    expect(stored().onboarding.choices).toMatchObject({ githubIntent: 'connect', integrations: { github: 'wanted' } });
    expect(mocks.readGithubLogin).not.toHaveBeenCalled();
  });

  it('GitHub com sessão do gh: lê a conta somente depois do clique', async () => {
    mocks.readGitSetup.mockResolvedValue({ gitInstalled: true, gitVersion: 'git version 2.50.0', userName: null, userEmail: null, ghInstalled: true, ghAuthenticated: true });
    mocks.readGithubLogin.mockResolvedValue('qa-user');
    useStartupStore.setState({ onboarding: { ...defaultStartupState().onboarding, step: 2 } });
    render(<FirstRunFlow onFinished={vi.fn()} />);
    await screen.findByText('git version 2.50.0');
    await waitFor(() => expect(screen.getByRole('radio', { name: /Usar configuração existente/ })).toBeEnabled());
    expect(mocks.readGithubLogin).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /Usar configuração existente/ }));
    expect(await screen.findByText('qa-user')).toBeInTheDocument();
    expect(stored().onboarding.choices.githubIntent).toBe('existing');
  });

  it('integrações sem sessão: "Precisa de autorização", intenção salva e nenhuma pergunta de host', async () => {
    useStartupStore.setState({ onboarding: { ...defaultStartupState().onboarding, step: 3 } });
    render(<FirstRunFlow onFinished={vi.fn()} />);
    const list = await screen.findByRole('list', { name: 'Integrações do Task Hub' });
    expect(within(list).getAllByText('Precisa de autorização')).toHaveLength(5);
    expect(mocks.loadTaskHub).not.toHaveBeenCalled();
    const trello = within(within(list).getByText('Trello').closest('li')!);
    fireEvent.click(trello.getByRole('button', { name: 'Conectar depois do login' }));
    expect(stored().onboarding.choices.integrations).toEqual({ trello: 'wanted' });
    expect(screen.queryByText('Host padrão')).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Host padrão' })).not.toBeInTheDocument();
    expect(stored().onboarding.choices).not.toHaveProperty('host');
  });

  it('revisão: lista pendências sem bloquear, permite editar e conclui de forma idempotente', async () => {
    const onFinished = vi.fn();
    useStartupStore.setState({ onboarding: { step: 4, presentedAt: '2026-10-26T09:00:00.000Z', completedAt: null, choices: { ...defaultStartupState().onboarding.choices, consentAcceptedAt: '2026-10-26T10:00:00.000Z', githubIntent: 'connect', integrations: { trello: 'wanted', github: 'wanted' } } } });
    render(<FirstRunFlow onFinished={onFinished} />);
    expect(await screen.findByText('Nenhum agente habilitado ainda.')).toBeInTheDocument();
    expect(screen.getByText('GitHub será autorizado após o login.')).toBeInTheDocument();
    expect(screen.getByText('Trello será autorizado após o login.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Editar Agentes habilitados' }));
    expect(await screen.findByRole('heading', { name: 'Seus agentes de IA' })).toBeInTheDocument();
    useStartupStore.getState().setOnboardingStep(4);
    fireEvent.click(await screen.findByRole('button', { name: /Concluir e continuar/ }));
    expect(onFinished).toHaveBeenCalledTimes(1);
    const first = stored().onboarding.completedAt;
    expect(first).toBeTruthy();
    expect(useStartupStore.getState().completeOnboarding()).toBe(true);
    expect(stored().onboarding.completedAt).toBe(first);
  });

  it('não conclui sem consentimento mesmo na revisão', async () => {
    useStartupStore.setState({ onboarding: { ...defaultStartupState().onboarding, step: 4 } });
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /Concluir e continuar/ })).toBeDisabled();
    expect(useStartupStore.getState().completeOnboarding()).toBe(false);
  });
});
