import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFERENCES_STORAGE_KEY } from '../../lib/preferences-storage';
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
  checkAgentAuth: vi.fn(),
}));
vi.mock('../setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../setup-service')>()), ...mocks }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), checkAgentAuth: mocks.checkAgentAuth }));
vi.mock('../../lib/app-links', () => ({ openAppLink: vi.fn(), LEGAL_LINKS: { terms: 'https://cactos.test/termos', privacy: null } }));
vi.mock('./AgentLoginTerminal', () => ({ AgentLoginTerminal: ({ name }: { name: string }) => <div role="dialog" aria-label={`Conectar ${name}`} /> }));

const env = {
  environmentKey: 'local',
  os: 'macos',
  architecture: 'aarch64',
  shell: '/bin/zsh',
  git: null,
  gh: null,
  agents: [
    { id: 'claude', name: 'Claude Code', path: '/usr/local/bin/claude', version: '2.1.0', detected: true, status: 'detected', compatibility: 'headless' },
    { id: 'gemini', name: 'Gemini CLI', path: '/usr/local/bin/gemini', version: '0.65.0', detected: true, status: 'detected', compatibility: 'headless' },
    { id: 'codex', name: 'Codex', path: null, version: null, detected: false, status: 'detected', compatibility: 'headless' },
  ],
};
const stored = () => JSON.parse(localStorage.getItem(STARTUP_STORAGE_KEY) ?? '{}');
const preferences = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}');
const startAt = (step: number, choices: Partial<ReturnType<typeof defaultStartupState>['onboarding']['choices']> = {}) =>
  useStartupStore.setState({ onboarding: { ...defaultStartupState().onboarding, step, presentedAt: '2026-10-26T09:00:00.000Z', choices: { ...defaultStartupState().onboarding.choices, ...choices } } });
const pick = (combo: string, option: string) => {
  fireEvent.click(screen.getByRole('combobox', { name: combo }));
  fireEvent.mouseDown(within(screen.getByRole('listbox', { name: combo })).getByRole('option', { name: new RegExp(option) }));
};

describe('FirstRunFlow (6 etapas depois do login)', () => {
  beforeEach(() => {
    localStorage.clear();
    useStartupStore.setState({ ...defaultStartupState(), reviewing: false });
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.scanEnvironment.mockResolvedValue(env);
    mocks.setAgentEnabled.mockResolvedValue(undefined);
    mocks.addManualAgent.mockResolvedValue(undefined);
    mocks.checkAgentAuth.mockResolvedValue('authenticated');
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

  it('boas-vindas: mostra ambiente e privacidade, exige o aceite e persiste a etapa', async () => {
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(screen.getByRole('progressbar', { name: 'Etapa 1 de 6' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Bem-vindo ao seu novo ambiente.' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Cactos IDE' })).toHaveClass('cx-brand--md');
    expect(await screen.findByText(/macos · aarch64/)).toBeInTheDocument();
    expect(screen.getByText('zsh', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/Modo local|Sem sessão ativa/)).toBeInTheDocument();
    const next = screen.getByRole('button', { name: /Continuar/ });
    expect(next).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Pular por enquanto' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Termos de Uso' })).toHaveAttribute('href', 'https://cactos.test/termos');
    fireEvent.click(screen.getByRole('checkbox', { name: /Li e aceito/ }));
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(await screen.findByRole('heading', { name: 'Aparência e editor' })).toBeInTheDocument();
    expect(stored().onboarding.step).toBe(1);
    expect(stored().onboarding.choices.consentAcceptedAt).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Voltar/ }));
    expect(await screen.findByRole('heading', { name: 'Bem-vindo ao seu novo ambiente.' })).toBeInTheDocument();
  });

  it('boas-vindas não fica "Detectando…" para sempre: erro com nova tentativa', async () => {
    mocks.scanEnvironment.mockRejectedValueOnce(new Error('sem resposta'));
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('sem resposta');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText(/macos · aarch64/)).toBeInTheDocument();
  });

  it('aparência e editor: galeria de temas, seletor, passo numérico e opções chegam às preferências reais', async () => {
    startAt(1);
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(screen.queryByText(/VS Code/i, { selector: 'h1, h2, button, label' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Detectar configuração/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Tema de código Dracula' }));
    expect(preferences().editorTheme).toBe('dracula');
    pick('Fonte do editor', 'Menlo');
    expect(preferences().editorFont).toBe('Menlo');
    const before = preferences().editorFontSize ?? 13;
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar tamanho da fonte do editor' }));
    expect(preferences().editorFontSize).toBe(before + 1);
    fireEvent.click(screen.getByRole('radio', { name: '4' }));
    expect(preferences().tabSize).toBe(4);
    fireEvent.click(screen.getByRole('switch', { name: /Minimapa/ }));
    expect(preferences().minimap).toBe(false);
    expect(screen.getByRole('radio', { name: 'Tema de código Dracula' })).toHaveAttribute('aria-checked', 'true');
  });

  it('seletor com teclado: setas escolhem e Esc fecha sem alterar', async () => {
    startAt(1);
    render(<FirstRunFlow onFinished={vi.fn()} />);
    const combo = screen.getByRole('combobox', { name: 'Fonte do editor' });
    fireEvent.keyDown(combo, { key: 'ArrowDown' });
    expect(screen.getByRole('listbox', { name: 'Fonte do editor' })).toBeInTheDocument();
    fireEvent.keyDown(combo, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    fireEvent.keyDown(combo, { key: 'ArrowDown' });
    fireEvent.keyDown(combo, { key: 'ArrowDown' });
    fireEvent.keyDown(combo, { key: 'Enter' });
    expect(preferences().editorFont).toBe('SF Mono');
  });

  it('terminal: galeria em grade, prévia que acompanha o tema, shell detectado e controles reais', async () => {
    startAt(2);
    render(<FirstRunFlow onFinished={vi.fn()} />);
    const gallery = screen.getByRole('radiogroup', { name: 'Tema do terminal' });
    expect(within(gallery).getAllByRole('radio')).toHaveLength(11);
    fireEvent.click(screen.getByRole('radio', { name: 'Tema do terminal Dracula' }));
    expect(preferences().terminalTheme).toBe('dracula');
    const preview = screen.getByRole('img', { name: /Prévia do terminal/ });
    expect(preview).toHaveTextContent('~/projects/cactos $ git status');
    expect(preview).toHaveTextContent('nothing to commit, working tree clean');
    expect(preview).toHaveStyle({ background: 'rgb(40, 42, 54)' });
    expect(await screen.findByText('Shell detectado: zsh')).toBeInTheDocument();
    expect(screen.queryByText(/o backend usa o shell do sistema/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar tamanho da fonte do terminal' }));
    expect(preferences().terminalFontSize).toBe(13);
    fireEvent.click(screen.getByRole('switch', { name: 'Cursor piscante' }));
    expect(preferences().terminalCursorBlink).toBe(false);
    pick('Fonte do terminal', 'JetBrains Mono');
    expect(preferences().terminalFont).toBe('JetBrains Mono');
  });

  it('agentes: instalado ≠ autenticado ≠ pronto; verificação real, habilitar só por escolha e caminho manual', async () => {
    startAt(3);
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Conecte seus agentes de IA' })).toBeInTheDocument();
    const claude = within((await screen.findByText('Claude Code')).closest('li')!);
    await waitFor(() => expect(claude.getByText('Pronto para usar')).toBeInTheDocument());
    const gemini = within(screen.getByText('Gemini CLI').closest('li')!);
    expect(gemini.getByText('Instalado · login não verificável')).toBeInTheDocument();
    expect(gemini.queryByRole('button', { name: /Verificar login/ })).not.toBeInTheDocument();
    expect(within(screen.getByText('Codex CLI').closest('li')!).getByText('Não instalado')).toBeInTheDocument();
    expect(mocks.checkAgentAuth).toHaveBeenCalledWith('claude');
    fireEvent.click(claude.getByRole('button', { name: 'Verificar login' }));
    await waitFor(() => expect(claude.getByText('Pronto para usar')).toBeInTheDocument());
    expect(mocks.checkAgentAuth).toHaveBeenCalledWith('claude');
    expect(mocks.setAgentEnabled).not.toHaveBeenCalled(); // nada é ativado sozinho
    fireEvent.click(claude.getByRole('button', { name: 'Ativar' }));
    await waitFor(() => expect(mocks.setAgentEnabled).toHaveBeenCalledWith('local', 'claude', true));
    fireEvent.click(within(screen.getByText('Codex CLI').closest('li')!).getByRole('button', { name: 'Informar caminho' }));
    fireEvent.change(screen.getByLabelText('Caminho do executável de Codex CLI'), { target: { value: '/opt/codex' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(mocks.addManualAgent).toHaveBeenCalledWith('local', 'codex', '/opt/codex'));
  });

  it('agentes: login não confirmado vira "Autenticação necessária" e erro de detecção é recuperável', async () => {
    mocks.checkAgentAuth.mockResolvedValue('not-confirmed');
    startAt(3);
    render(<FirstRunFlow onFinished={vi.fn()} />);
    const claude = within((await screen.findByText('Claude Code')).closest('li')!);
    fireEvent.click(claude.getByRole('button', { name: 'Verificar login' }));
    await waitFor(() => expect(claude.getByText('Autenticação necessária')).toBeInTheDocument());
    expect(screen.queryByText('Cursor Agent CLI')).not.toBeInTheDocument();
    mocks.detectAgentsProgressively.mockRejectedValueOnce(new Error('sem permissão'));
    fireEvent.click(screen.getByRole('button', { name: 'Detectar novamente' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('sem permissão');
  });

  it('conexões: GitHub real (sem sessão explica o login), gh só lê a conta após o clique e integrações são opcionais', async () => {
    mocks.readGitSetup.mockResolvedValue({ gitInstalled: true, gitVersion: 'git version 2.50.0', userName: null, userEmail: null, ghInstalled: true, ghAuthenticated: true });
    mocks.readGithubLogin.mockResolvedValue('qa-user');
    startAt(4);
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Conecte suas ferramentas' })).toBeInTheDocument();
    expect(await screen.findByText('git version 2.50.0')).toBeInTheDocument();
    expect(screen.getByText(/Entre na conta Cactos para autorizar o GitHub/)).toBeInTheDocument();
    expect(mocks.readGithubLogin).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: /Usar a sessão do GitHub CLI/ }));
    expect(await screen.findByText('qa-user')).toBeInTheDocument();
    expect(stored().onboarding.choices.githubIntent).toBe('existing');
    const list = screen.getByRole('list', { name: 'Integrações do Task Hub' });
    expect(within(list).getAllByText('Requer login')).toHaveLength(4);
    expect(within(list).queryByRole('button', { name: /^Conectar$/ })).not.toBeInTheDocument(); // sem botões fictícios
    fireEvent.click(within(within(list).getByText('Trello').closest('li')!).getByRole('radio', { name: 'Configurar depois' }));
    expect(stored().onboarding.choices.integrations).toMatchObject({ trello: 'wanted' });
    expect(screen.getByRole('button', { name: 'Pular por enquanto' })).toBeInTheDocument();
  });

  it('pular por enquanto avança, registra a etapa adiada e não ativa nem conecta nada', async () => {
    startAt(3);
    render(<FirstRunFlow onFinished={vi.fn()} />);
    await screen.findByText('Claude Code');
    fireEvent.click(screen.getByRole('button', { name: 'Pular por enquanto' }));
    expect(await screen.findByRole('heading', { name: 'Conecte suas ferramentas' })).toBeInTheDocument();
    expect(stored().onboarding).toMatchObject({ step: 4, choices: { deferred: ['agents'], githubIntent: null, integrations: {} } });
    expect(mocks.setAgentEnabled).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(await screen.findByRole('heading', { name: 'Seu ambiente está pronto.' })).toBeInTheDocument();
    expect(screen.getByText(/Etapas adiadas: Agentes de IA/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pular por enquanto' })).not.toBeInTheDocument();
  });

  it('retoma o onboarding interrompido na etapa salva, sem refazer as anteriores', async () => {
    startAt(2, { consentAcceptedAt: '2026-10-26T10:00:00.000Z' });
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(screen.getByRole('progressbar', { name: 'Etapa 3 de 6' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Terminal' })).toBeInTheDocument();
  });

  it('resumo: seções reais, editar volta à etapa e concluir é idempotente', async () => {
    const onFinished = vi.fn();
    startAt(5, { consentAcceptedAt: '2026-10-26T10:00:00.000Z', integrations: { trello: 'wanted' } });
    render(<FirstRunFlow onFinished={onFinished} />);
    expect(screen.getByRole('heading', { name: 'Seu ambiente está pronto.' })).toBeInTheDocument();
    for (const section of ['Aparência', 'Terminal', 'Agentes', 'Conexões']) expect(screen.getByRole('region', { name: section })).toBeInTheDocument();
    expect(await screen.findByText('Shell detectado: zsh')).toBeInTheDocument();
    expect(screen.getAllByText('Claude Code, Gemini CLI').length).toBeGreaterThan(0);
    expect(screen.getByText('Trello')).toBeInTheDocument();
    expect(screen.queryByText(/Verificando…$/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Editar Agentes' }));
    expect(await screen.findByRole('heading', { name: 'Conecte seus agentes de IA' })).toBeInTheDocument();
    useStartupStore.getState().setOnboardingStep(5);
    fireEvent.click(await screen.findByRole('button', { name: /Entrar no Cactos IDE/ }));
    expect(onFinished).toHaveBeenCalledTimes(1);
    const first = stored().onboarding.completedAt;
    expect(first).toBeTruthy();
    expect(useStartupStore.getState().completeOnboarding()).toBe(true);
    expect(stored().onboarding.completedAt).toBe(first);
  });

  it('não conclui sem o consentimento dos documentos publicados', async () => {
    startAt(5);
    render(<FirstRunFlow onFinished={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /Entrar no Cactos IDE/ })).toBeDisabled();
    expect(useStartupStore.getState().completeOnboarding()).toBe(false);
  });
});
