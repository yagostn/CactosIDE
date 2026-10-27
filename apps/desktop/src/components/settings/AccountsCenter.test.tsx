import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CactosUser } from '../../lib/auth-client';
import { CactosAuthContext } from '../AuthGate';
import { DialogHost } from '../shared/dialogs';
import { TooltipProvider } from '../shared/Tooltip';
import { AccountsCenter } from './AccountsCenter';

const mocks = vi.hoisted(() => ({ detect: vi.fn(), probe: vi.fn(), auth: vi.fn(), gh: vi.fn(), logout: vi.fn(), openLink: vi.fn(), taskhub: { providers: vi.fn(), connections: vi.fn() } }));
vi.mock('../../startup/setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../startup/setup-service')>()), detectAgentsProgressively: mocks.detect }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, probeExecutable: mocks.probe, checkAgentAuth: mocks.auth, githubAuthStatus: mocks.gh, detectRemoteAgents: vi.fn(async () => []) }));
vi.mock('../../lib/auth-client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/auth-client')>()), logoutCactos: mocks.logout, cactosAuthConfigured: true }));
vi.mock('../../lib/app-links', () => ({ openAppLink: mocks.openLink, LEGAL_LINKS: {} }));
vi.mock('../../lib/taskhub-client', () => ({ listTaskHubProviders: mocks.taskhub.providers, listTaskHubConnections: mocks.taskhub.connections, connectTaskHubProvider: vi.fn(), getTaskHubFlow: vi.fn(), cancelTaskHubFlow: vi.fn(), disconnectTaskHubConnection: vi.fn() }));

const PATHS: Record<string, string> = { claude: '/bin/claude', codex: '/bin/codex', gemini: '/bin/gemini' };
const user: CactosUser = { id: 'u', name: 'Ana', email: 'ana@test.invalid', role: 'user', emailVerified: true };
const setup = (props: Partial<React.ComponentProps<typeof AccountsCenter>> = {}, withUser: CactosUser | null = user) =>
  render(<TooltipProvider><DialogHost /><CactosAuthContext.Provider value={withUser}><AccountsCenter projectPath="/work/p" {...props} /></CactosAuthContext.Provider></TooltipProvider>);

describe('Contas de provedores', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => typeof mock === 'function' && mock.mockReset());
    mocks.taskhub.providers.mockReset(); mocks.taskhub.connections.mockReset();
    mocks.detect.mockImplementation(async (ids: string[], onResult: (p: unknown) => void) => { for (const id of ids) onResult({ agent: { id, name: id, path: PATHS[id] ?? null, version: '1', detected: Boolean(PATHS[id]), status: 'detected', compatibility: 'x' }, elapsedMs: 1, cached: false }); return { firstMs: 1, totalMs: 1 }; });
    mocks.probe.mockResolvedValue({ found: true, path: '/usr/bin/gh', executable: true, version: null, checkRan: false, checkError: null });
    mocks.gh.mockResolvedValue({ installed: true, authenticated: true, user: 'octo' });
    mocks.auth.mockResolvedValue('authenticated');
    mocks.logout.mockResolvedValue(undefined);
    mocks.taskhub.providers.mockResolvedValue([{ provider: 'github', configured: true, label: 'GitHub' }]);
    mocks.taskhub.connections.mockResolvedValue([]);
  });

  it('mostra um cartão com logo e estado para Cactos, GitHub e cada agente instalado', async () => {
    const { container } = setup();
    expect(await screen.findByRole('list', { name: 'Conta Cactos' })).toHaveTextContent('Ana · ana@test.invalid');
    expect(within(screen.getByRole('list', { name: 'Conta Cactos' })).getByText('Conectado')).toBeInTheDocument();
    expect(container.querySelector('img[src="/brand/cactos-mark-green.png"]')).toBeInTheDocument();
    const github = within(await screen.findByRole('list', { name: 'Contas do GitHub' }));
    await waitFor(() => expect(github.getByText('Conectado')).toBeInTheDocument());
    expect(github.getByText(/Autenticado como octo/)).toBeInTheDocument();
    const agents = within(await screen.findByRole('list', { name: 'Logins dos agentes' }));
    await waitFor(() => expect(agents.getAllByRole('listitem')).toHaveLength(3));
    for (const name of ['Claude Code', 'OpenAI Codex CLI', 'Gemini CLI']) expect(agents.getByText(name, { selector: 'strong' })).toBeInTheDocument();
    expect(container.querySelector('img[src="/logos/claude-ai-icon.svg"]')).toBeInTheDocument();
    expect(container.querySelector('img[src="/logos/gemini.svg"]')).toBeInTheDocument();
  });

  it('login de agente: nada é consultado sozinho; Verificar usa o comando oficial; Conectar/Reconectar abrem o login no terminal', async () => {
    const onRunAgentLogin = vi.fn();
    setup({ onRunAgentLogin });
    const agents = within(await screen.findByRole('list', { name: 'Logins dos agentes' }));
    const claude = await waitFor(() => agents.getByText('Claude Code', { selector: 'strong' }).closest('.ag-row') as HTMLElement);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(within(claude).getByText('Não verificado')).toBeInTheDocument();
    expect(within(claude).getByRole('button', { name: /Conectar/ })).toBeInTheDocument();
    fireEvent.click(within(claude).getByRole('button', { name: 'Verificar' }));
    await waitFor(() => expect(within(claude).getAllByText('Conectado').length).toBeGreaterThan(0));
    expect(mocks.auth).toHaveBeenCalledWith('claude');
    fireEvent.click(within(claude).getByRole('button', { name: /Reconectar/ }));
    expect(onRunAgentLogin).toHaveBeenCalledWith({ id: 'claude', name: 'Claude Code', path: '/bin/claude', args: ['auth', 'login'] });
  });

  it('login não confirmado mostra aviso e o botão Conectar', async () => {
    mocks.auth.mockResolvedValue('not-confirmed');
    setup({ onRunAgentLogin: vi.fn() });
    const agents = within(await screen.findByRole('list', { name: 'Logins dos agentes' }));
    const codex = await waitFor(() => agents.getByText('OpenAI Codex CLI', { selector: 'strong' }).closest('.ag-row') as HTMLElement);
    fireEvent.click(within(codex).getByRole('button', { name: 'Verificar' }));
    expect(await within(codex).findByText('Login não confirmado')).toBeInTheDocument();
    expect(within(codex).getByRole('button', { name: /Conectar/ })).toBeInTheDocument();
  });

  it('agente sem comando de login oferece abrir o agente para conectar', async () => {
    const onOpenAgent = vi.fn();
    setup({ onOpenAgent });
    const agents = within(await screen.findByRole('list', { name: 'Logins dos agentes' }));
    const gemini = await waitFor(() => agents.getByText('Gemini CLI', { selector: 'strong' }).closest('.ag-row') as HTMLElement);
    expect(within(gemini).queryByRole('button', { name: 'Verificar' })).not.toBeInTheDocument();
    fireEvent.click(within(gemini).getByRole('button', { name: /Abrir para conectar/ }));
    expect(onOpenAgent).toHaveBeenCalledWith({ id: 'gemini', name: 'Gemini CLI', path: '/bin/gemini' });
  });

  it('GitHub CLI sem login oferece Conectar (gh auth login); sem gh, instruções oficiais', async () => {
    mocks.gh.mockResolvedValue({ installed: true, authenticated: false, user: null });
    const onRunAgentLogin = vi.fn();
    const view = setup({ onRunAgentLogin });
    const github = within(await screen.findByRole('list', { name: 'Contas do GitHub' }));
    fireEvent.click(await github.findByRole('button', { name: /Conectar/ }));
    expect(onRunAgentLogin).toHaveBeenCalledWith({ id: 'gh', name: 'GitHub CLI', path: '/usr/bin/gh', args: ['auth', 'login'] });
    view.unmount();
    mocks.probe.mockResolvedValue({ found: false, path: null, executable: false, version: null, checkRan: false, checkError: null });
    mocks.gh.mockResolvedValue({ installed: false, authenticated: false, user: null });
    setup({ onRunAgentLogin });
    const again = within(await screen.findByRole('list', { name: 'Contas do GitHub' }));
    fireEvent.click(await again.findByRole('button', { name: /Ver instruções/ }));
    expect(mocks.openLink).toHaveBeenCalledWith('https://cli.github.com');
  });

  it('Conta Cactos: Reconectar e Sair encerram a sessão; sem sessão aparece Desconectado com Conectar', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
    setup();
    const cactos = within(await screen.findByRole('list', { name: 'Conta Cactos' }));
    fireEvent.click(cactos.getByRole('button', { name: /Reconectar/ }));
    await waitFor(() => expect(mocks.logout).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it('sem sessão Cactos mostra Desconectado e o botão Conectar', async () => {
    setup({}, null);
    const cactos = within(await screen.findByRole('list', { name: 'Conta Cactos' }));
    expect(cactos.getByText('Desconectado')).toBeInTheDocument();
    expect(cactos.getByRole('button', { name: 'Conectar' })).toBeInTheDocument();
  });

  it('integração GitHub do Task Hub aparece com seu cartão (Conectar GitHub)', async () => {
    setup();
    expect(await screen.findByRole('button', { name: /Conectar GitHub/ })).toBeInTheDocument();
  });
});
