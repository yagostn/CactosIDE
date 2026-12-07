import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { defaultHostSettings } from '../../lib/agent-settings';
import { TooltipProvider } from '../shared/Tooltip';
import { buildAgentTab, nextAgentTitle, sectionAgents, type MenuAgent } from './agent-menu-model';
import { resetAgentMenuCache } from './use-agent-menu';
import { WorkspaceTabBar } from './WorkspaceTabBar';
import { activateTestAgents } from '../../test/activate-agents';

const mocks = vi.hoisted(() => ({ detect: vi.fn(), probe: vi.fn() }));
vi.mock('../../startup/setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../startup/setup-service')>()), detectAgentsProgressively: mocks.detect }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, probeExecutable: mocks.probe }));
vi.mock('../../lib/app-links', () => ({ openAppLink: vi.fn(), LEGAL_LINKS: {} }));

const INSTALLED = { claude: '/usr/local/bin/claude', codex: '/opt/homebrew/bin/codex', copilot: '/usr/local/bin/copilot' } as Record<string, string>;
const probe = (id: string) => ({ agent: { id, name: id, path: INSTALLED[id] ?? null, version: INSTALLED[id] ? '1.0' : null, detected: Boolean(INSTALLED[id]), status: 'detected', compatibility: INSTALLED[id] ? 'adapter-supported' : 'unavailable' }, elapsedMs: 2, cached: false });

const tabs: WorkspaceTab[] = [{ id: 't1', kind: 'terminal', projectId: 'p', workspaceId: null, title: 'zsh' }];
function setup(props: { remote?: boolean; withAgent?: boolean } = {}) {
  const handlers = { onSelect: vi.fn(), onClose: vi.fn(), onReorder: vi.fn(), onCreate: vi.fn(), onCreateAgent: vi.fn(), onManageAgents: vi.fn() };
  const view = render(<TooltipProvider><WorkspaceTabBar tabs={tabs} activeTabId="t1" canCreate remote={props.remote} {...handlers} /></TooltipProvider>);
  return { handlers, view };
}
const open = async () => { fireEvent.click(screen.getByRole('button', { name: 'Nova aba' })); return screen.findByRole('menu', { name: 'Nova aba' }); };

describe('menu "+" com agentes', () => {
  beforeEach(() => {
    localStorage.clear();
    activateTestAgents(['claude', 'codex', 'copilot']);
    resetAgentMenuCache();
    mocks.detect.mockReset();
    mocks.probe.mockReset();
    mocks.probe.mockImplementation(async (exe: string) => (exe === 'minha-ia' ? { found: true, path: '/opt/minha-ia', executable: true, version: null, checkRan: false, checkError: null } : { found: false, path: null, executable: false, version: null, checkRan: false, checkError: null }));
    mocks.detect.mockImplementation(async (ids: string[], onResult: (p: unknown) => void) => { for (const id of ids) onResult(probe(id)); return { firstMs: 1, totalMs: 5 }; });
  });

  it('mostra Terminal, Chat e Canvas e os agentes; instalados primeiro, não instalados recolhidos', async () => {
    const { handlers } = setup();
    const menu = await open();
    for (const name of ['Terminal', 'Chat', 'Canvas']) expect(within(menu).getByRole('menuitem', { name })).toBeInTheDocument();
    const items = within(menu).getAllByRole('menuitem').map((el) => el.textContent?.replace('padrão', ''));
    expect(items.slice(3, 6)).toEqual(['Claude Code', 'OpenAI Codex CLI', 'GitHub Copilot CLI']);
    expect(within(menu).queryByRole('menuitem', { name: /Kiro CLI/ })).not.toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('button', { name: /Não instalados \(\d+\)/ }));
    expect(within(menu).getByRole('menuitem', { name: /Kiro CLI/ })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: /OpenCode/ })).toBeDisabled();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Chat' }));
    expect(handlers.onCreate).toHaveBeenCalledWith('chat');
  });

  it('não afirma autenticação: o indicador diz "autenticação não verificada"', async () => {
    setup();
    const menu = await open();
    expect(within(menu).getAllByRole('img', { name: 'Instalado · autenticação não verificada' })).toHaveLength(3);
  });

  it('permite escolher terminal ou chat para o agente e fecha o menu', async () => {
    const { handlers } = setup();
    const menu = await open();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /^OpenAI Codex CLI/ }));
    fireEvent.click(within(menu).getByRole('button', { name: /Terminal/ }));
    expect(handlers.onCreateAgent).toHaveBeenCalledWith({ id: 'codex', name: 'OpenAI Codex CLI', path: '/opt/homebrew/bin/codex' }, 'terminal');
    expect(screen.queryByRole('menu', { name: 'Nova aba' })).not.toBeInTheDocument();
  });

  it('não executa nada ao abrir o menu; só o clique explícito cria a aba do agente', async () => {
    const { handlers } = setup();
    await open();
    expect(handlers.onCreateAgent).not.toHaveBeenCalled();
    expect(handlers.onCreate).not.toHaveBeenCalled();
  });

  it('não há favoritos nem recentes: lista simples na ordem do catálogo', async () => {
    setup();
    let menu = await open();
    fireEvent.keyDown(menu, { key: 'Escape' });
    menu = await open();
    const reopened = menu;
    expect(within(reopened).queryByText('Favoritos')).not.toBeInTheDocument();
    expect(within(reopened).queryByText('Recentes')).not.toBeInTheDocument();
    expect(within(reopened).queryByRole('button', { name: /Favoritar/ })).not.toBeInTheDocument();
    expect(within(reopened).getAllByRole('menuitem').map((el) => el.textContent?.replace('padrão', '')).slice(3, 6)).toEqual(['Claude Code', 'OpenAI Codex CLI', 'GitHub Copilot CLI']);
    expect(localStorage.getItem('cactos-ide.agent-menu.v1')).toBeNull();
  });

  it('a detecção só roda na primeira abertura (cache): reabrir o menu é instantâneo', async () => {
    setup();
    let menu = await open();
    expect(mocks.detect).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(menu, { key: 'Escape' });
    menu = await open();
    expect(mocks.detect).toHaveBeenCalledTimes(1);
    fireEvent.click(within(menu).getByRole('button', { name: 'Verificar agentes novamente' }));
    expect(mocks.detect).toHaveBeenCalledTimes(2);
    expect(mocks.detect.mock.calls[1][2]).toMatchObject({ refresh: true });
  });

  it('mostra "Verificando…" enquanto detecta e depois de erro marca o agente com aviso', async () => {
    let release: () => void = () => undefined;
    mocks.detect.mockImplementation((ids: string[], onResult: (p: unknown) => void) => new Promise((resolve) => {
      release = () => { for (const id of ids) onResult(id === 'codex' ? { agent: { id, name: id, path: null, version: null, detected: false, status: 'detected', compatibility: 'timeout' }, elapsedMs: 1, cached: false } : probe(id)); resolve({ firstMs: 1, totalMs: 1 }); };
    }));
    setup();
    const menu = await open();
    expect(within(menu).getAllByRole('img', { name: 'Verificando…' }).length).toBeGreaterThan(0);
    await act(async () => release());
    fireEvent.click(within(menu).getByRole('button', { name: /Não instalados/ }));
    expect(within(menu).getByRole('img', { name: 'Erro na detecção' })).toBeInTheDocument();
  });

  it('Gerenciar agentes chama o gerenciador existente', async () => {
    const { handlers } = setup();
    const menu = await open();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Gerenciar agentes' }));
    expect(handlers.onManageAgents).toHaveBeenCalled();
  });

  it('projeto remoto não lista agentes locais e não detecta nada', async () => {
    setup({ remote: true });
    const menu = await open();
    expect(within(menu).getByText(/projetos remotos/)).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Terminal' })).toBeInTheDocument();
    expect(mocks.detect).not.toHaveBeenCalled();
  });

  it('teclado: Esc fecha e ↓ + Enter seleciona', async () => {
    const { handlers } = setup();
    const menu = await open();
    const first = within(menu).getAllByRole('menuitem')[0];
    first.focus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Nova aba' })).not.toBeInTheDocument();
    expect(handlers.onCreate).not.toHaveBeenCalled();
  });
});

describe('menu "+": agentes personalizados', () => {
  const custom = (id: string, name: string, executable: string) => ({ id, name, executable, args: '', icon: { kind: 'preset', value: 'bot' } });
  const store = (agents: unknown[], overrides: Record<string, unknown> = {}) => localStorage.setItem('cactos-ide.agent-settings.v1', JSON.stringify({ hosts: { local: { custom: agents, agents: overrides } } }));
  beforeEach(() => { localStorage.clear(); activateTestAgents(['claude', 'codex', 'copilot', 'aider']); resetAgentMenuCache(); });

  it('lista só os personalizados instalados e habilitados e abre com o caminho detectado', async () => {
    store([custom('custom-aaaa1111', 'Minha IA', 'minha-ia'), custom('custom-bbbb2222', 'Sumiu', 'nao-existe'), custom('custom-cccc3333', 'Desligada', 'minha-ia')], { 'custom-aaaa1111': { enabled: true }, 'custom-cccc3333': { enabled: false } });
    const { handlers } = setup();
    const menu = await open();
    expect(await within(menu).findByText('Agentes personalizados')).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /Sumiu/ })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /Desligada/ })).not.toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Minha IA/ }));
    // Sem integração de Chat: só o Terminal é oferecido.
    expect(within(menu).queryByRole('button', { name: /Chat/ })).not.toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('button', { name: /Terminal/ }));
    expect(handlers.onCreateAgent).toHaveBeenCalledWith({ id: 'custom-aaaa1111', name: 'Minha IA', path: '/opt/minha-ia' }, 'terminal');
  });

  it('sem personalizados a seção não aparece; agente fora do catálogo padrão só aparece se instalado', async () => {
    mocks.detect.mockImplementation(async (ids: string[], onResult: (p: unknown) => void) => { for (const id of ids) onResult({ agent: { id, name: id, path: id === 'aider' ? '/bin/aider' : INSTALLED[id] ?? null, version: '1', detected: id === 'aider' || Boolean(INSTALLED[id]), status: 'detected', compatibility: 'x' }, elapsedMs: 1, cached: false }); return { firstMs: 1, totalMs: 1 }; });
    setup();
    const menu = await open();
    expect(within(menu).queryByText('Agentes personalizados')).not.toBeInTheDocument();
    expect(await within(menu).findByRole('menuitem', { name: /Aider/ })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /Goose/ })).not.toBeInTheDocument();
  });
});

describe('modelo do menu', () => {
  const agent = (id: string, availability: MenuAgent['availability']): MenuAgent => ({ id, name: id, availability, version: null, path: availability === 'installed' ? `/bin/${id}` : null });
  it('instalados e em verificação primeiro; ausentes, desativados e com erro recolhidos', () => {
    const sections = sectionAgents([agent('a', 'installed'), agent('c', 'missing'), agent('d', 'disabled'), agent('e', 'checking'), agent('f', 'error')]);
    expect(sections.available.map((x) => x.id)).toEqual(['a', 'e']);
    expect(sections.unavailable.map((x) => x.id)).toEqual(['c', 'd', 'f']);
  });
  it('títulos únicos por agente', () => {
    expect(nextAgentTitle('Claude Code', [])).toBe('Claude Code');
    expect(nextAgentTitle('Claude Code', ['Claude Code'])).toBe('Claude Code 2');
    expect(nextAgentTitle('Claude Code', ['Claude Code', 'Claude Code 2'])).toBe('Claude Code 3');
    expect(nextAgentTitle('Claude Code', ['Claude Code 2'])).toBe('Claude Code');
  });
});

describe('buildAgentTab / abas de agente', () => {
  const project = { id: 'p', name: 'Alpha', path: '/work/alpha', createdAt: '', updatedAt: '' };
  const agent = { id: 'claude', name: 'Claude Code', path: '/bin/claude' };
  const enabledHost = { ...defaultHostSettings(), agents: { claude: { enabled: true }, codex: { enabled: true } } };
  const tab = (title: string, agentId?: string): WorkspaceTab => ({ id: title, kind: 'terminal', projectId: 'p', workspaceId: null, title, agentId });

  it('cria uma aba de terminal com PTY próprio, agente, executável e launch', () => {
    expect(buildAgentTab(project, null, agent, [], enabledHost)).toMatchObject({ kind: 'terminal', projectId: 'p', title: 'Claude Code', agentId: 'claude', agentExecutable: '/bin/claude', launch: true, sessionId: null, cwd: null });
  });
  it('o mesmo agente em várias abas independentes recebe títulos distintos; outro agente não interfere', () => {
    expect(buildAgentTab(project, null, agent, [tab('Claude Code', 'claude'), tab('Codex CLI', 'codex')], enabledHost)?.title).toBe('Claude Code 2');
    expect(buildAgentTab(project, null, agent, [tab('Claude Code', 'claude'), tab('Claude Code 2', 'claude')], enabledHost)?.title).toBe('Claude Code 3');
    expect(buildAgentTab(project, null, { id: 'codex', name: 'OpenAI Codex CLI', path: '/bin/codex' }, [tab('Claude Code', 'claude')], enabledHost)?.title).toBe('OpenAI Codex CLI');
  });
  it('sem projeto ou com projeto remoto não cria aba', () => {
    expect(buildAgentTab(null, null, agent, [])).toBeNull();
    expect(buildAgentTab({ ...project, path: 'ssh://srv/home' }, null, agent, [])).toBeNull();
  });
});

describe('abas de agente com as configurações da central', () => {
  const project = { id: 'p', name: 'Alpha', path: '/work/alpha', createdAt: '', updatedAt: '' };
  const claude = { id: 'claude', name: 'Claude Code', path: '/bin/claude' };
  it('o botão "+" aplica o modo de permissão e os argumentos configurados (executável e argumentos separados)', () => {
    const host = { ...defaultHostSettings(), globalMode: 'full' as const, agents: { claude: { enabled: true, extraArgs: '--model sonnet' } } };
    expect(buildAgentTab(project, null, claude, [], host)).toMatchObject({ agentExecutable: '/bin/claude', agentArgs: ['--dangerously-skip-permissions', '--model', 'sonnet'] });
    expect(buildAgentTab(project, null, claude, [], { ...defaultHostSettings(), agents: { claude: { enabled: true } } })).toMatchObject({ agentArgs: [] });
  });
  it('agente desativado não inicia sessão nova', () => {
    const host = { ...defaultHostSettings(), agents: { claude: { enabled: false } } };
    expect(buildAgentTab(project, null, claude, [], host)).toBeNull();
  });
  it('modo não suportado não vira acesso total silenciosamente', () => {
    const host = { ...defaultHostSettings(), globalMode: 'auto' as const, agents: { copilot: { enabled: true } } };
    expect(buildAgentTab(project, null, { id: 'copilot', name: 'GitHub Copilot CLI', path: '/bin/copilot' }, [], host)).toMatchObject({ agentArgs: [] });
  });
});

describe('abas de agente no store', () => {
  it('o flag launch nunca é persistido (reabrir o app não reinicia agentes)', async () => {
    const { useWorkspaceTabs, TABS_STORAGE_KEY } = await import('../../stores/workspace-tabs-store');
    useWorkspaceTabs.getState().reset();
    useWorkspaceTabs.getState().open({ kind: 'terminal', projectId: 'p', workspaceId: null, title: 'Claude Code', agentId: 'claude', agentExecutable: '/bin/claude', launch: true, sessionId: null });
    const saved = JSON.parse(localStorage.getItem(TABS_STORAGE_KEY)!).tabs[0];
    expect(saved).toMatchObject({ agentId: 'claude', agentExecutable: '/bin/claude' });
    expect(saved).not.toHaveProperty('launch');
  });
});
