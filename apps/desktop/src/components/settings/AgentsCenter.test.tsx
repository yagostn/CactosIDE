import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearAgentAuthCache } from '../../lib/agent-auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SshConnection } from '@cactos-ide/shared-types';
import { AGENT_SETTINGS_KEY, hostSettings, readAgentSettings } from '../../lib/agent-settings';
import { updateAgent, updateHost, writeAgentSettings } from '../../lib/agent-settings';
import { DialogHost } from '../shared/dialogs';
import { TooltipProvider } from '../shared/Tooltip';
import { AgentsCenter } from './AgentsCenter';

const mocks = vi.hoisted(() => ({ detect: vi.fn(), remote: vi.fn(), auth: vi.fn(), openLink: vi.fn(), setAgentEnabled: vi.fn(), configure: vi.fn(), clearPath: vi.fn() }));
vi.mock('../../startup/setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../startup/setup-service')>()), detectAgentsProgressively: mocks.detect, setAgentEnabled: mocks.setAgentEnabled }));
vi.mock('../../startup/onboarding/AgentLoginTerminal', () => ({ AgentLoginTerminal: ({ name }: { name: string }) => <div role="dialog" aria-label={`Conectar ${name}`} /> }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, detectRemoteAgents: mocks.remote, checkAgentAuth: mocks.auth, configureEnvironmentItem: mocks.configure, clearAgentExecutableOverride: mocks.clearPath }));
vi.mock('../../lib/app-links', () => ({ openAppLink: mocks.openLink, LEGAL_LINKS: {} }));

const PATHS: Record<string, string> = { claude: '/Users/a/.local/bin/claude', codex: '/Users/a/.local/bin/codex', gemini: '/Users/a/.local/bin/gemini', copilot: '/opt/homebrew/bin/copilot' };
const probe = (id: string) => ({ agent: { id, name: id, path: PATHS[id] ?? null, version: PATHS[id] ? '1.2.3' : null, detected: Boolean(PATHS[id]), status: 'detected', compatibility: PATHS[id] ? 'adapter-supported' : 'unavailable' }, elapsedMs: 1, cached: false });
const ssh: SshConnection[] = [{ id: 'ssh-1', name: 'VPS', host: 'h.test', port: 22, username: 'u', identityFile: null, forwardAgent: 0, createdAt: '', updatedAt: '' } as never];

const setup = (props: Partial<React.ComponentProps<typeof AgentsCenter>> = {}) =>
  render(<TooltipProvider><DialogHost /><AgentsCenter hostId="local" sshConnections={ssh} {...props} /></TooltipProvider>);
const row = (name: string) => within(screen.getByRole('list', { name: 'Agentes instalados' })).getByText(name, { selector: 'strong' }).closest('.ag-row') as HTMLElement;
const stored = (host = 'local') => hostSettings(readAgentSettings(), host);

describe('Central de agentes', () => {
  beforeEach(() => {
    clearAgentAuthCache();
    localStorage.clear();
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.detect.mockImplementation(async (ids: string[], onResult: (p: unknown) => void) => { for (const id of ids) onResult(probe(id)); return { firstMs: 1, totalMs: 2 }; });
    mocks.remote.mockResolvedValue([{ id: 'claude', installed: true, executable: 'claude', version: '9.9' }, { id: 'codex', installed: false, executable: 'codex', version: null }]);
    mocks.auth.mockResolvedValue('authenticated');
    mocks.configure.mockResolvedValue(undefined);
    mocks.clearPath.mockResolvedValue(undefined);
    mocks.setAgentEnabled.mockImplementation(async (host: string, id: string, enabled: boolean) => {
      writeAgentSettings(updateHost(readAgentSettings(), host, (current) => updateAgent(current, id, { enabled })));
    });
  });

  it('mostra título, subtítulo e as seções na ordem pedida, em português', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Agentes de IA' })).toBeInTheDocument();
    expect(screen.getByText('Gerencie seus agentes, conexões, comandos e permissões.')).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent?.replace(/\d+$/, '').trim());
    expect(headings).toEqual(['Host atual', 'Agente padrão', 'Permissões dos agentes', 'Agentes instalados', 'Agentes disponíveis', 'Seus agentes personalizados', 'Configurações avançadas']);
    for (const english of ['Own settings', 'Installed', 'Default']) expect(screen.queryByText(english)).not.toBeInTheDocument();
  });

  it('separa instalados dos disponíveis só pela detecção real (catálogo não implica instalado)', async () => {
    setup();
    await screen.findByRole('list', { name: 'Agentes instalados' });
    const installed = within(screen.getByRole('list', { name: 'Agentes instalados' }));
    await waitFor(() => expect(installed.getAllByRole('listitem')).toHaveLength(4));
    expect(installed.getByText('Claude Code')).toBeInTheDocument();
    const available = within(screen.getByRole('list', { name: 'Agentes disponíveis para instalar' }));
    expect(available.queryByText('Kiro CLI')).not.toBeInTheDocument();
    expect(available.getByText('Cline CLI')).toBeInTheDocument();
    expect(available.getByText('Mistral Vibe')).toBeInTheDocument();
    // agentes fora do catálogo padrão (Aider, Goose…) não são oferecidos quando ausentes
    expect(available.queryByText('Aider')).not.toBeInTheDocument();
    expect(available.queryAllByRole('listitem')).toHaveLength(2);
    expect(available.queryByText('Claude Code')).not.toBeInTheDocument();
  });

  it('ativar/desativar sem desinstalar e persistir; desativado não é escolhível como padrão', async () => {
    setup();
    const claude = await waitFor(() => row('Claude Code'));
    fireEvent.click(within(claude).getByRole('switch', { name: 'Ativar Claude Code' }));
    await waitFor(() => expect(stored().agents.claude?.enabled).toBe(true));
    fireEvent.click(within(claude).getByRole('switch', { name: 'Desativar Claude Code' }));
    await waitFor(() => expect(stored().agents.claude?.enabled).toBe(false));
    expect(within(claude).getByRole('button', { name: 'Definir padrão' })).toBeDisabled();
    const group = screen.getByRole('radiogroup', { name: 'Agente padrão' });
    expect(within(group).queryByRole('radio', { name: /Claude Code/ })).not.toBeInTheDocument();
    fireEvent.click(within(claude).getByRole('switch', { name: 'Ativar Claude Code' }));
    await waitFor(() => expect(stored().agents.claude?.enabled).toBe(true));
  });

  it('agente padrão: automático por padrão, escolha explícita só entre instalados e habilitados', async () => {
    setup();
    const group = await screen.findByRole('radiogroup', { name: 'Agente padrão' });
    expect(within(group).getByRole('radio', { name: 'Automático' })).toHaveAttribute('aria-checked', 'true');
    expect(await screen.findByText(/nenhum agente instalado e habilitado/)).toBeInTheDocument();
    expect(within(group).queryByRole('radio', { name: /Kiro/ })).not.toBeInTheDocument();
    fireEvent.click(within(await waitFor(() => row('Gemini CLI'))).getByRole('switch', { name: 'Ativar Gemini CLI' }));
    fireEvent.click(await within(group).findByRole('radio', { name: /Gemini CLI/ }));
    expect(stored().defaultAgent).toBe('gemini');
    expect(screen.getByText(/Padrão: Gemini CLI/)).toBeInTheDocument();
  });

  it('permissão global: 4 modos; "Acesso total" só depois de confirmar e nunca é o padrão', async () => {
    setup();
    const group = await screen.findByRole('radiogroup', { name: 'Permissão global' });
    expect(within(group).getByRole('radio', { name: /Configurações próprias/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(group).getByRole('radio', { name: /Pedir aprovação/ }));
    expect(stored().globalMode).toBe('ask');
    fireEvent.click(within(group).getByRole('radio', { name: /Acesso total/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Ativar acesso total?' });
    expect(stored().globalMode).toBe('ask');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(stored().globalMode).toBe('ask');
    fireEvent.click(within(group).getByRole('radio', { name: /Acesso total/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ativar acesso total' }));
    await waitFor(() => expect(stored().globalMode).toBe('full'));
  });

  it('permissão individual prevalece e mudar o global não apaga a exceção; "global" volta a herdar', async () => {
    setup();
    const claude = await waitFor(() => row('Claude Code'));
    fireEvent.click(within(claude).getByRole('button', { name: 'Configurar Claude Code' }));
    const modes = within(claude).getByRole('radiogroup', { name: 'Permissão de Claude Code' });
    fireEvent.click(within(modes).getByRole('radio', { name: 'Aprovar automaticamente' }));
    expect(stored().agents.claude?.mode).toBe('auto');
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Permissão global' })).getByRole('radio', { name: /Pedir aprovação/ }));
    expect(stored().globalMode).toBe('ask');
    expect(stored().agents.claude?.mode).toBe('auto');
    expect(within(claude).getByText(/individual/)).toBeInTheDocument();
    fireEvent.click(within(modes).getByRole('radio', { name: 'Usar global' }));
    expect(within(claude).getByText(/\(global\)/)).toBeInTheDocument();
  });

  it('fechar o card não regrava campos vazios nem perde a permissão individual', async () => {
    setup();
    const claude = await waitFor(() => row('Claude Code'));
    fireEvent.click(within(claude).getByRole('button', { name: 'Configurar Claude Code' }));
    fireEvent.click(within(within(claude).getByRole('radiogroup', { name: 'Permissão de Claude Code' })).getByRole('radio', { name: 'Pedir aprovação' }));
    expect(stored().agents.claude?.mode).toBe('ask');
    fireEvent.blur(within(claude).getByLabelText('Executável personalizado de Claude Code'));
    fireEvent.blur(within(claude).getByLabelText('Argumentos adicionais de Claude Code'));
    fireEvent.click(within(claude).getByRole('button', { name: 'Configurar Claude Code' }));
    expect(mocks.clearPath).not.toHaveBeenCalled();
    expect(stored().agents.claude?.mode).toBe('ask');
  });

  it('modo não suportado pela CLI fica desabilitado e o global cai em "Configurações próprias" com aviso (nunca em acesso total)', async () => {
    setup();
    const copilot = await waitFor(() => row('GitHub Copilot CLI'));
    fireEvent.click(within(copilot).getByRole('button', { name: 'Configurar GitHub Copilot CLI' }));
    expect(within(within(copilot).getByRole('radiogroup', { name: 'Permissão de GitHub Copilot CLI' })).getByRole('radio', { name: 'Aprovar automaticamente' })).toBeDisabled();
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Permissão global' })).getByRole('radio', { name: /Aprovar automaticamente/ }));
    expect(within(copilot).getByText(/modo escolhido não suportado/)).toBeInTheDocument();
    expect(within(copilot).getByLabelText('Comando efetivo de GitHub Copilot CLI').textContent).toBe('/opt/homebrew/bin/copilot');
    expect(within(copilot).getByText(/não oferece o modo/)).toBeInTheDocument();
  });

  it('mostra o comando efetivo com executável e argumentos separados conforme o modo', async () => {
    setup();
    const codex = await waitFor(() => row('OpenAI Codex CLI'));
    fireEvent.click(within(codex).getByRole('button', { name: 'Configurar OpenAI Codex CLI' }));
    fireEvent.click(within(within(codex).getByRole('radiogroup', { name: 'Permissão de OpenAI Codex CLI' })).getByRole('radio', { name: 'Aprovar automaticamente' }));
    expect(within(codex).getByLabelText('Comando efetivo de OpenAI Codex CLI').textContent).toBe('/Users/a/.local/bin/codex --ask-for-approval never --sandbox workspace-write');
    expect(within(codex).getByText(/Caminho detectado/)).toBeInTheDocument();
    expect(within(codex).getByText('1.2.3')).toBeInTheDocument();
  });

  it('argumentos adicionais: válidos entram no comando; inseguros são recusados e não são salvos', async () => {
    setup();
    const claude = await waitFor(() => row('Claude Code'));
    fireEvent.click(within(claude).getByRole('button', { name: 'Configurar Claude Code' }));
    const input = within(claude).getByLabelText('Argumentos adicionais de Claude Code');
    fireEvent.change(input, { target: { value: '--model sonnet' } });
    fireEvent.blur(input);
    expect(stored().agents.claude?.extraArgs).toBe('--model sonnet');
    expect(within(claude).getByLabelText('Comando efetivo de Claude Code').textContent).toContain('--model sonnet');
    fireEvent.change(input, { target: { value: '--x; rm -rf /' } });
    fireEvent.blur(input);
    expect(within(claude).getByRole('alert')).toHaveTextContent(/não permitido/);
    expect(stored().agents.claude?.extraArgs).toBe('--model sonnet');
  });

  it('executável personalizado é validado e salvo', async () => {
    setup();
    const claude = await waitFor(() => row('Claude Code'));
    fireEvent.click(within(claude).getByRole('button', { name: 'Configurar Claude Code' }));
    const input = within(claude).getByLabelText('Executável personalizado de Claude Code');
    fireEvent.change(input, { target: { value: '/opt/claude-beta' } });
    fireEvent.blur(input);
    await waitFor(() => expect(stored().agents.claude?.executable).toBe('/opt/claude-beta'));
    expect(mocks.configure).toHaveBeenCalledWith('local', null, 'claude', '/opt/claude-beta');
    expect(within(claude).getByLabelText('Comando efetivo de Claude Code').textContent).toBe('/opt/claude-beta');
  });

  it('disponíveis para instalar: instruções oficiais, comando só para copiar e nenhum instalador executado', async () => {
    setup();
    const list = await screen.findByRole('list', { name: 'Agentes disponíveis para instalar' });
    expect(within(list).queryByText('OpenCode')).not.toBeInTheDocument();
    expect(within(list).getByText('npm install -g cline')).toBeInTheDocument();
    expect(within(list).getByText('uv tool install --python 3.14 mistral-vibe')).toBeInTheDocument();
    expect(within(list).getAllByText('Terminal')).toHaveLength(2);
    expect(within(list).queryByText('Não verificado')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Instalar$/ })).not.toBeInTheDocument();
  });

  it.each([
    ['cline', 'Cline CLI'],
    ['mistral-vibe', 'Mistral Vibe'],
  ])('%s é detectado como terminal, mantém login não verificável e só inicia login após clique', async (id, name) => {
    mocks.detect.mockImplementation(async (ids: string[], onResult: (probe: unknown) => void) => {
      for (const itemId of ids) {
        const result = probe(itemId);
        if (itemId === id) onResult({ ...result, agent: { ...result.agent, path: `/usr/bin/${id === 'mistral-vibe' ? 'vibe' : 'cline'}`, detected: true } });
        else onResult(result);
      }
      return { firstMs: 1, totalMs: 2 };
    });
    setup();
    const agentRow = await waitFor(() => row(name));
    expect(within(agentRow).getByText('Terminal')).toBeInTheDocument();
    expect(within(agentRow).getByText('Login não verificável')).toBeInTheDocument();
    expect(mocks.auth).not.toHaveBeenCalledWith(id);
    fireEvent.click(within(agentRow).getByRole('button', { name: /Logar/ }));
    expect(await screen.findByRole('dialog', { name: `Conectar ${name}` })).toBeInTheDocument();
  });

  it('mostra se está logado (verificação automática, só leitura) e o botão Logar abre o login oficial no navegador', async () => {
    mocks.auth.mockImplementation(async (id: string) => (id === 'claude' ? 'not-confirmed' : 'authenticated'));
    const onRunAgentLogin = vi.fn();
    setup({ onRunAgentLogin });
    const claude = await waitFor(() => row('Claude Code'));
    await waitFor(() => expect(within(claude).getByText('Sem login')).toBeInTheDocument());
    expect(mocks.auth).toHaveBeenCalledWith('claude');
    await waitFor(() => expect(within(row('OpenAI Codex CLI')).getByText('Logado')).toBeInTheDocument());
    expect(within(row('OpenAI Codex CLI')).queryByRole('button', { name: /Logar/ })).not.toBeInTheDocument();
    fireEvent.click(within(claude).getByRole('button', { name: /Logar/ }));
    expect(await screen.findByRole('dialog', { name: 'Conectar Claude Code' })).toBeInTheDocument();
    expect(onRunAgentLogin).not.toHaveBeenCalled();
    fireEvent.click(within(claude).getByRole('button', { name: 'Configurar Claude Code' }));
    mocks.auth.mockResolvedValue('authenticated');
    fireEvent.click(within(claude).getByRole('button', { name: 'Verificar login' }));
    await waitFor(() => expect(within(claude).getByText('Logado')).toBeInTheDocument());
  });

  it('host SSH: usa a detecção remota, não mistura com o local e guarda configurações separadas', async () => {
    const view = setup();
    const claude = await waitFor(() => row('Claude Code'));
    fireEvent.click(within(claude).getByRole('switch', { name: 'Ativar Claude Code' }));
    await waitFor(() => expect(stored('local').agents.claude?.enabled).toBe(true));
    view.unmount();
    setup({ hostId: 'ssh-1' });
    await waitFor(() => expect(mocks.remote).toHaveBeenCalledWith('ssh://ssh-1/'));
    const installed = within(await screen.findByRole('list', { name: 'Agentes instalados' }));
    await waitFor(() => expect(installed.getAllByRole('listitem')).toHaveLength(1));
    expect(installed.getByText('Claude Code')).toBeInTheDocument();
    expect(within(row('Claude Code')).getByRole('switch', { name: 'Ativar Claude Code' })).toBeInTheDocument();
    expect(screen.getAllByText(/SSH · VPS/).length).toBeGreaterThan(0);
    expect(screen.getByText(/detecção remota cobre/)).toBeInTheDocument();
    expect(stored('ssh-1').agents.claude?.enabled).toBeUndefined();
  });

  it('oculta a lista de prioridade automática e "Restaurar" limpa só este host', async () => {
    setup();
    await screen.findByRole('heading', { name: /Agentes instalados/ });
    expect(screen.queryByText('Prioridade do modo automático')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Prioridade do modo automático' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }));
    expect(stored().autoOrder[0]).toBe('claude');
    expect(JSON.parse(localStorage.getItem(AGENT_SETTINGS_KEY)!).hosts.local.globalMode).toBe('own');
  });

  it('"Atualizar agentes" refaz a detecção ignorando o cache', async () => {
    setup();
    await waitFor(() => expect(mocks.detect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: /Atualizar agentes/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /Atualizar agentes/ }));
    await waitFor(() => expect(mocks.detect).toHaveBeenCalledTimes(2));
    expect(mocks.detect.mock.calls[1][2]).toMatchObject({ refresh: true });
  });

  it('erro de detecção aparece e não deixa agentes "verificando" para sempre', async () => {
    mocks.detect.mockRejectedValue(new Error('sem permissão'));
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent('sem permissão');
  });
});
