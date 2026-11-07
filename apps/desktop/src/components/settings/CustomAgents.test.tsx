import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SshConnection } from '@cactos-ide/shared-types';
import { buildAgentCommand } from '../../lib/agent-command';
import { AGENT_SETTINGS_KEY, addCustomAgent, defaultHostSettings, hostSettings, readAgentSettings, removeCustomAgent, resolveDefaultAgent, resolveDefinition, updateAgent } from '../../lib/agent-settings';
import { agentDisplayName, agentLogo } from '../../lib/agent-meta';
import { DialogHost } from '../shared/dialogs';
import { TooltipProvider } from '../shared/Tooltip';
import { AgentsCenter } from './AgentsCenter';
import { riskyArgs, validCommand } from './CustomAgentDialog';

const mocks = vi.hoisted(() => ({ detect: vi.fn(), probe: vi.fn(), openLink: vi.fn() }));
vi.mock('../../startup/setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../startup/setup-service')>()), detectAgentsProgressively: mocks.detect }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, probeExecutable: mocks.probe, detectRemoteAgents: vi.fn(async () => []), checkAgentAuth: vi.fn() }));
vi.mock('../../lib/app-links', () => ({ openAppLink: mocks.openLink, LEGAL_LINKS: {} }));

const ssh: SshConnection[] = [{ id: 'ssh-1', name: 'VPS' } as never];
const found = { found: true, path: '/usr/local/bin/minha-ia', executable: true, version: null, checkRan: false, checkError: null };
const stored = (host = 'local') => hostSettings(readAgentSettings(), host);
const setup = (props: Partial<React.ComponentProps<typeof AgentsCenter>> = {}) => render(<TooltipProvider><DialogHost /><AgentsCenter hostId="local" sshConnections={ssh} {...props} /></TooltipProvider>);

const fill = async (name: string, command: string, args = '') => {
  fireEvent.click(await screen.findByRole('button', { name: /Adicionar agente personalizado/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Adicionar agente CLI' });
  fireEvent.change(within(dialog).getByLabelText('Nome do agente'), { target: { value: name } });
  fireEvent.change(within(dialog).getByLabelText('Comando executável'), { target: { value: command } });
  if (args) fireEvent.change(within(dialog).getByLabelText('Argumentos de inicialização'), { target: { value: args } });
  return dialog;
};

describe('Agentes personalizados', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.detect.mockImplementation(async (ids: string[], onResult: (p: unknown) => void) => { for (const id of ids) onResult({ agent: { id, name: id, path: id === 'claude' || id === 'aider' ? `/bin/${id}` : null, version: '1.0', detected: id === 'claude' || id === 'aider', status: 'detected', compatibility: 'x' }, elapsedMs: 1, cached: false }); return { firstMs: 1, totalMs: 1 }; });
    mocks.probe.mockResolvedValue(found);
  });

  it('a seção explica e mostra o botão; o catálogo padrão tem só os 8 agentes (mais secundários já instalados)', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: /Seus agentes personalizados/ })).toBeInTheDocument();
    expect(screen.getByText(/Não encontrou seu agente\? Adicione qualquer ferramenta de IA/)).toBeInTheDocument();
    const installed = within(await screen.findByRole('list', { name: 'Agentes instalados' }));
    await waitFor(() => expect(installed.getByText('Aider')).toBeInTheDocument()); // secundário instalado continua acessível
    const available = within(screen.getByRole('list', { name: 'Agentes disponíveis para instalar' }));
    expect(available.getAllByRole('listitem')).toHaveLength(3);
    expect(available.queryByText('Goose')).not.toBeInTheDocument();
  });

  it('cadastra, mostra na lista, persiste por host e usa só "Configurações próprias"', async () => {
    setup();
    const dialog = await fill('Minha IA', 'minha-ia', '--chat');
    expect(within(dialog).getByLabelText('Permissões')).toBeDisabled();
    expect(within(dialog).getByText('Este agente utiliza suas próprias configurações de permissão.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar agente' }));
    await waitFor(() => expect(stored().custom).toHaveLength(1));
    expect(stored().custom[0]).toMatchObject({ name: 'Minha IA', executable: 'minha-ia', args: '--chat', icon: { kind: 'preset', value: 'bot' } });
    expect(stored().custom[0].id).toMatch(/^custom-[a-z0-9]{10}$/);
    const list = within(await screen.findByRole('list', { name: 'Agentes personalizados' }));
    expect(await list.findByText('Instalado')).toBeInTheDocument();
    fireEvent.click(list.getByRole('button', { name: 'Configurar Minha IA' }));
    expect(list.getByText('Este agente utiliza suas próprias configurações de permissão.')).toBeInTheDocument();
    const modes = list.getByRole('radiogroup', { name: 'Permissão de Minha IA' });
    for (const name of ['Pedir aprovação', 'Aprovar automaticamente', 'Acesso total']) expect(within(modes).getByRole('radio', { name })).toBeDisabled();
    expect(stored('ssh-1').custom).toEqual([]);
  });

  it('valida: nome e comando obrigatórios, comando/argumentos seguros e aviso para argumentos que reduzem proteções', async () => {
    setup();
    const dialog = await fill('', '');
    expect(within(dialog).getByRole('button', { name: 'Adicionar agente' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Nome do agente'), { target: { value: 'X' } });
    fireEvent.change(within(dialog).getByLabelText('Comando executável'), { target: { value: 'a; rm -rf /' } });
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/Comando inválido/);
    expect(within(dialog).getByRole('button', { name: 'Adicionar agente' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Comando executável'), { target: { value: 'meu-agente' } });
    fireEvent.change(within(dialog).getByLabelText('Argumentos de inicialização'), { target: { value: '$(whoami)' } });
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/Argumento não permitido/);
    fireEvent.change(within(dialog).getByLabelText('Argumentos de inicialização'), { target: { value: '--yolo' } });
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/desativar proteções/);
    expect(within(dialog).getByRole('button', { name: 'Adicionar agente' })).toBeEnabled(); // aviso não bloqueia
  });

  it('"Testar conexão" só roda por clique e o argumento de verificação é opcional', async () => {
    setup();
    const dialog = await fill('Minha IA', 'minha-ia');
    expect(mocks.probe).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Testar conexão' }));
    await waitFor(() => expect(mocks.probe).toHaveBeenCalledWith('minha-ia', [], true));
    const results = await within(dialog).findByRole('list', { name: 'Resultado do teste' });
    expect(within(results).getByText('/usr/local/bin/minha-ia')).toBeInTheDocument();
    expect(within(results).getByText(/Compatível com sessões PTY/)).toBeInTheDocument();
    expect(within(results).getByText(/Versão não verificada/)).toBeInTheDocument();
    mocks.probe.mockResolvedValue({ ...found, checkRan: true, version: 'minha-ia 3.1' });
    fireEvent.change(within(dialog).getByLabelText('Argumento de verificação'), { target: { value: '--version' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Testar conexão' }));
    await waitFor(() => expect(mocks.probe).toHaveBeenLastCalledWith('minha-ia', ['--version'], true));
    expect(await within(dialog).findByText('minha-ia 3.1')).toBeInTheDocument();
  });

  it('executável ausente é informado, sem bloquear o cadastro', async () => {
    mocks.probe.mockResolvedValue({ found: false, path: null, executable: false, version: null, checkRan: false, checkError: null });
    setup();
    const dialog = await fill('Futuro', 'ainda-nao-instalado');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Testar conexão' }));
    expect(await within(dialog).findByText('Executável não encontrado neste computador.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Adicionar agente' })).toBeEnabled();
  });

  it('"Detectar" preenche o caminho; host SSH desativa os testes', async () => {
    setup();
    const dialog = await fill('Minha IA', 'minha-ia');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Detectar' }));
    await waitFor(() => expect((within(dialog).getByLabelText('Caminho do executável') as HTMLInputElement).value).toBe('/usr/local/bin/minha-ia'));
    expect(mocks.probe).toHaveBeenCalledWith('minha-ia', [], false);
    fireEvent.change(within(dialog).getByLabelText('Host'), { target: { value: 'ssh-1' } });
    expect(within(dialog).getByRole('button', { name: 'Testar conexão' })).toBeDisabled();
    expect(within(dialog).getByText(/só está disponível no computador local/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar agente' }));
    await waitFor(() => expect(stored('ssh-1').custom).toHaveLength(1));
    expect(stored('local').custom).toEqual([]);
  });

  it('ícone padrão com prévia e imagem local validada (tipo e tamanho)', async () => {
    setup();
    const dialog = await fill('Minha IA', 'minha-ia');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Raio' }));
    expect(within(dialog).getByRole('radio', { name: 'Raio' })).toHaveAttribute('aria-checked', 'true');
    expect(within(dialog).getByLabelText('Prévia do ícone').querySelector('img')!.getAttribute('src')).toContain('image/svg+xml');
    const input = within(dialog).getByLabelText('Imagem do ícone');
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.gif', { type: 'image/gif' })] } });
    expect(await within(dialog).findByText(/PNG, JPEG, WebP ou SVG/)).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [new File(['x'.repeat(90 * 1024)], 'grande.png', { type: 'image/png' })] } });
    expect(await within(dialog).findByText(/até 80 KB/)).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [new File(['\x89PNG'], 'ok.png', { type: 'image/png' })] } });
    await waitFor(() => expect(within(dialog).getByLabelText('Prévia do ícone').querySelector('img')!.getAttribute('src')).toMatch(/^data:image\/png;base64,/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar agente' }));
    await waitFor(() => expect(stored().custom[0].icon.kind).toBe('image'));
  });

  it('editar, ativar/desativar, definir padrão e remover (com confirmação) sem tocar em outros dados', async () => {
    setup();
    const dialog = await fill('Minha IA', 'minha-ia');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar agente' }));
    const list = within(await screen.findByRole('list', { name: 'Agentes personalizados' }));
    await list.findByText('Instalado');
    fireEvent.click(list.getByRole('switch', { name: 'Ativar Minha IA' }));
    await waitFor(() => expect(stored().agents[stored().custom[0].id]?.enabled).toBe(true));
    fireEvent.click(list.getByRole('button', { name: 'Definir padrão' }));
    await waitFor(() => expect(stored().defaultAgent).toBe(stored().custom[0].id));
    expect(resolveDefaultAgent(stored(), new Set([stored().custom[0].id]))).toBe(stored().custom[0].id);
    fireEvent.click(list.getByRole('switch', { name: 'Desativar Minha IA' }));
    await waitFor(() => expect(stored().agents[stored().custom[0].id]?.enabled).toBe(false));
    fireEvent.click(list.getByRole('button', { name: 'Configurar Minha IA' }));
    fireEvent.click(list.getByRole('button', { name: 'Editar' }));
    const edit = await screen.findByRole('dialog', { name: 'Editar agente CLI' });
    expect((within(edit).getByLabelText('Nome do agente') as HTMLInputElement).value).toBe('Minha IA');
    fireEvent.change(within(edit).getByLabelText('Nome do agente'), { target: { value: 'Minha IA 2' } });
    fireEvent.click(within(edit).getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(stored().custom[0].name).toBe('Minha IA 2'));
    expect(stored().custom).toHaveLength(1);
    fireEvent.click(list.getByRole('button', { name: 'Remover' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remover' , hidden: false }).catch(() => screen.getAllByRole('button', { name: 'Remover' }).at(-1)!));
    await waitFor(() => expect(stored().custom).toEqual([]));
    expect(stored().defaultAgent).toBe('auto');
  });

  it('não exibe a ação abrir agente no cartão do agente personalizado', async () => {
    setup();
    const dialog = await fill('Minha IA', 'minha-ia');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar agente' }));
    const list = within(await screen.findByRole('list', { name: 'Agentes personalizados' }));
    await list.findByText('Instalado');
    expect(list.queryByRole('button', { name: /Abrir agente/ })).not.toBeInTheDocument();
  });
});

describe('modelo dos agentes personalizados', () => {
  const custom = { id: 'custom-abcd1234', name: 'Minha IA', executable: 'minha-ia', args: '--chat --model x', icon: { kind: 'preset' as const, value: 'bot' as const } };
  beforeEach(() => localStorage.clear());

  it('definição só com "Configurações próprias"; comando sem nenhum argumento de permissão presumido', () => {
    const host = updateAgent(addCustomAgent(defaultHostSettings(), custom), custom.id, { enabled: true });
    host.globalMode = 'full';
    const definition = resolveDefinition(host, custom.id)!;
    expect(definition.modes.own).not.toBeNull();
    expect([definition.modes.ask, definition.modes.auto, definition.modes.full]).toEqual([null, null, null]);
    const command = buildAgentCommand(custom.id, host, '/usr/local/bin/minha-ia', 'posix')!;
    expect(command.args).toEqual(['--chat', '--model', 'x']);
    expect(command.mode).toMatchObject({ chosen: 'full', applied: 'own', downgraded: true });
    expect(command.args.join(' ')).not.toMatch(/yolo|dangerously|force/);
    expect(command.line).toBe("'minha-ia' '--chat' '--model' 'x'\r");
    expect(command.warnings[0]).toMatch(/não oferece o modo/);
  });

  it('o caminho configurado vence o nome; nome e ícone resolvem em todo o app', () => {
    const host = addCustomAgent(defaultHostSettings(), { ...custom, path: '/opt/ia/minha-ia' });
    expect(buildAgentCommand(custom.id, host, null, 'posix')!.executable).toBe('/opt/ia/minha-ia');
    localStorage.setItem(AGENT_SETTINGS_KEY, JSON.stringify({ hosts: { local: host } }));
    expect(agentDisplayName(custom.id)).toBe('Minha IA');
    expect(agentLogo(custom.id)).toMatch(/^data:image\/svg\+xml/);
  });

  it('remover limpa o cadastro, as configurações dele e o padrão; nada mais', () => {
    let host = addCustomAgent(defaultHostSettings(), custom);
    host = updateAgent({ ...host, defaultAgent: custom.id }, custom.id, { enabled: false });
    host = updateAgent(host, 'claude', { enabled: false });
    const after = removeCustomAgent(host, custom.id);
    expect(after.custom).toEqual([]);
    expect(after.agents[custom.id]).toBeUndefined();
    expect(after.agents.claude?.enabled).toBe(false);
    expect(after.defaultAgent).toBe('auto');
  });

  it('configurações lidas descartam cadastros inválidos e mantêm os válidos (compatível com dados antigos)', () => {
    localStorage.setItem(AGENT_SETTINGS_KEY, JSON.stringify({ hosts: { local: { agents: { claude: { enabled: false } }, custom: [custom, { ...custom, id: 'custom-zzzz9999', name: '' }, { ...custom, id: 'invalido' }, { ...custom, id: 'custom-eeee5555', args: '; rm -rf /' }, { ...custom, id: 'custom-ffff6666', icon: { kind: 'image', value: 'javascript:alert(1)' } }] } } }));
    const host = stored();
    expect(host.custom.map((agent) => agent.id)).toEqual(['custom-abcd1234', 'custom-eeee5555', 'custom-ffff6666']);
    expect(host.custom[1].args).toBe('');
    expect(host.custom[2].icon).toEqual({ kind: 'preset', value: 'bot' });
    expect(host.agents.claude?.enabled).toBe(false);
    // configuração antiga (sem "custom") continua válida
    localStorage.setItem(AGENT_SETTINGS_KEY, JSON.stringify({ hosts: { local: { globalMode: 'ask' } } }));
    expect(stored()).toMatchObject({ globalMode: 'ask', custom: [] });
  });

  it('validações do formulário', () => {
    expect(validCommand('meu-agente')).toBe(true);
    expect(validCommand('/usr/local/bin/meu agente')).toBe(true);
    expect(validCommand('a b')).toBe(false);
    expect(validCommand('a;b')).toBe(false);
    expect(validCommand('a; rm -rf /')).toBe(false);
    expect(validCommand('C:\\Program Files (x86)\\ia\\ia.exe')).toBe(true);
    expect(riskyArgs(['--yolo', '--ok', '--force=true'])).toEqual(['--yolo', '--force=true']);
  });
});
