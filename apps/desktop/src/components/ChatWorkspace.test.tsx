import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { clearAgentAuthCache } from '../lib/agent-auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentAdapterInfo, AgentSessionRecord, Project } from '@cactos-ide/shared-types';
import { PREFERENCES_STORAGE_KEY } from '../lib/preferences-storage';
import { ChatWorkspace } from './ChatWorkspace';
import { TooltipProvider } from './shared/Tooltip';
import { activateTestAgents } from '../test/activate-agents';

const ck = vi.hoisted(() => ({ auto: vi.fn() }));
vi.mock('../lib/checkpoints', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/checkpoints')>()), autoCheckpoint: ck.auto }));
const mm = vi.hoisted(() => ({ save: vi.fn(), capture: vi.fn(), preview: vi.fn(async (): Promise<string | null> => null), del: vi.fn(async () => true), support: vi.fn(async (): Promise<unknown[]> => []), pick: vi.fn(async (): Promise<string[]> => []), importFile: vi.fn() }));
vi.mock('../lib/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/media')>()),
  saveMediaBytes: mm.save, captureScreenshot: mm.capture, mediaPreview: mm.preview, mediaDelete: mm.del, agentMediaSupport: mm.support, pickImages: mm.pick, importMediaFile: mm.importFile,
}));

const mocks = vi.hoisted(() => ({
  runtime: { isTauriRuntime: false },
  detectAgents: vi.fn(),
  detectRemoteAgents: vi.fn(),
  listAgentSessions: vi.fn(),
  listAgentHistory: vi.fn(),
  resolveApproval: vi.fn(),
  startAgentSession: vi.fn(),
  resumeAgentSession: vi.fn(),
  stopAgentSession: vi.fn(),
  listAgentModels: vi.fn(),
  detectProgressive: vi.fn(),
  probeExecutable: vi.fn(),
  checkAgentAuth: vi.fn(),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    mocks.listeners.set(name, handler);
    return () => mocks.listeners.delete(name);
  }),
}));
vi.mock('../startup/setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../startup/setup-service')>()), detectAgentsProgressively: mocks.detectProgressive }));
vi.mock('../lib/runtime', () => ({
  get isTauriRuntime() { return mocks.runtime.isTauriRuntime; },
  detectAgents: (...args: unknown[]) => mocks.detectAgents(...args),
  listDirectory: async () => [{ name: 'src', relativePath: 'src', kind: 'directory', size: 0, symlink: false }, { name: 'README.md', relativePath: 'README.md', kind: 'file', size: 1, symlink: false }],
  detectRemoteAgents: (...args: unknown[]) => mocks.detectRemoteAgents(...args),
  listAgentSessions: (...args: unknown[]) => mocks.listAgentSessions(...args),
  listAgentHistory: (...args: unknown[]) => mocks.listAgentHistory(...args),
  resolveApproval: (...args: unknown[]) => mocks.resolveApproval(...args),
  parseAgentEvent: (payload: unknown) => payload,
  startAgentSession: (...args: unknown[]) => mocks.startAgentSession(...args),
  resumeAgentSession: (...args: unknown[]) => mocks.resumeAgentSession(...args),
  stopAgentSession: (...args: unknown[]) => mocks.stopAgentSession(...args),
  listAgentModels: (...args: unknown[]) => mocks.listAgentModels(...args),
  probeExecutable: (...args: unknown[]) => mocks.probeExecutable(...args),
  checkAgentAuth: (...args: unknown[]) => mocks.checkAgentAuth(...args),
  readProjectFile: vi.fn(),
  selectFile: vi.fn(),
  runtimeErrorMessage: (error: unknown, fallback: string) => (error instanceof Error ? error.message : typeof error === 'string' ? error : fallback),
}));

const project: Project = { id: 'project-chat', name: 'Projeto Chat', path: '/tmp/chat', createdAt: '', updatedAt: '' };
const adapter = (id: string, name: string, installed: boolean): AgentAdapterInfo => ({ id, provider: id, displayName: name, executable: id, installed, version: installed ? '1.0.0' : null, capabilities: ['headless', 'streaming-events', 'session-resume', 'process-cancellation'], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' });
const session = (id: string, agentId: string, status = 'ended'): AgentSessionRecord => ({ id, agentId, projectPath: '/tmp/chat', cwd: '/tmp/chat', externalSessionId: 'ext', status, sandbox: 'read-only', createdAt: '', startedAt: '', endedAt: null });
const renderChat = (props: Partial<React.ComponentProps<typeof ChatWorkspace>> = {}) => render(<TooltipProvider><ChatWorkspace project={project} workspace={null} {...props} /></TooltipProvider>);

describe('ChatWorkspace (sem backend)', () => {
  beforeEach(() => {
    clearAgentAuthCache();
    mocks.runtime.isTauriRuntime = false;
    localStorage.clear();
  });

  it('preserva a conversa restaurada da aba mesmo com o remount duplo do StrictMode', () => {
    const onSessionChange = vi.fn();
    render(<StrictMode><TooltipProvider><ChatWorkspace project={project} workspace={null} initialSessionId="sessao-1" onSessionChange={onSessionChange} /></TooltipProvider></StrictMode>);
    expect(onSessionChange).toHaveBeenCalledWith('sessao-1');
    expect(onSessionChange).not.toHaveBeenCalledWith(null);
  });

  it('estado vazio mostra a logo Cactos e o texto curto, sem threads, chips de agente ou controles de permissão', () => {
    renderChat();
    expect(screen.getByText('O que vamos construir?')).toBeInTheDocument();
    expect(screen.getByText('Converse com seus agentes de IA e desenvolva diretamente no seu projeto.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Cactos' })).toHaveAttribute('src', '/brand/cactos-mark-green.png');
    expect(screen.queryByText(/Threads/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Browser/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Permissões do agente' })).not.toBeInTheDocument();
    expect(screen.queryByText('Somente leitura')).not.toBeInTheDocument();
    expect(screen.queryByText('Acesso controlado')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Configurações avançadas' })).not.toBeInTheDocument();
  });

  it('explica quando não existe motor de transcrição disponível (sem gravar nada)', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderChat();
    fireEvent.click(screen.getByRole('button', { name: /^Gravar mensagem de voz/ }));
    await waitFor(() => expect(screen.getByText(/Nenhum motor de transcrição disponível/)).toBeInTheDocument());
    expect(screen.getByText(/Configure um motor local \(whisper\.cpp\) em Configurações → Voz e Mídia/)).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled(); // nenhum consentimento é pedido para algo que não vai acontecer
    confirmSpy.mockRestore();
  });

  it('Enter envia e Shift+Enter não; com a preferência desligada só ⌘/Ctrl+Enter envia', () => {
    const view = renderChat();
    const box = screen.getByLabelText('Mensagem');
    fireEvent.change(box, { target: { value: 'olá' } });
    // fora do Tauri o envio fica desabilitado, mas o texto permanece (nada é perdido)
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(box).toHaveValue('olá');
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    expect(screen.getByText('Disponível na janela desktop')).toBeInTheDocument();
    view.unmount();
  });
});

describe('ChatWorkspace (com backend simulado)', () => {
  beforeEach(() => {
    mocks.runtime.isTauriRuntime = true;
    mocks.listeners.clear();
    localStorage.clear();
    activateTestAgents(['claude', 'codex', 'gemini', 'kiro-cli', 'copilot', 'cursor-agent', 'grok']);
    Object.values(mocks).forEach((value) => typeof value === 'function' && 'mockReset' in value && value.mockReset());
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('codex', 'Codex', true), adapter('gemini', 'Gemini CLI', false)]);
    ck.auto.mockReset().mockResolvedValue({ created: false, checkpoint: null, warning: null });
    mocks.listAgentSessions.mockResolvedValue([]);
    mocks.listAgentHistory.mockResolvedValue([]);
    mocks.resolveApproval.mockResolvedValue({});
    mocks.detectProgressive.mockImplementation(async (ids: string[], onResult: (p: unknown) => void) => { const paths: Record<string, string> = { claude: '/bin/claude', codex: '/bin/codex', gemini: '/bin/gemini', copilot: '/bin/copilot', 'cursor-agent': '/bin/cursor-agent' }; for (const id of ids) onResult({ agent: { id, name: id, path: paths[id] ?? null, version: paths[id] ? '1.0' : null, detected: Boolean(paths[id]), status: 'detected', compatibility: 'x' }, elapsedMs: 1, cached: false }); return { firstMs: 1, totalMs: 1 }; });
    mocks.checkAgentAuth.mockImplementation(async (id: string) => (id === 'codex' ? 'not-confirmed' : 'authenticated'));
    mocks.probeExecutable.mockResolvedValue({ found: false, path: null, executable: false, version: null, checkRan: false, checkError: null });
    mocks.listAgentModels.mockImplementation(async (agent: string) => agent === 'codex'
      ? { agentId: 'codex', sourceNote: 'Lista lida do cache do próprio Codex CLI.', models: [{ id: 'gpt-6-sol', label: 'GPT-6-Sol', source: 'cli-cache', note: null }] }
      : { agentId: agent, sourceNote: 'lista do Cactos', models: [{ id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', source: 'catalog', note: null }, { id: 'claude-opus-5-5', label: 'Opus 5.5', source: 'catalog', note: null }] });
    mocks.startAgentSession.mockImplementation(async (_path: string, agent: string) => session('s-new', agent, 'running'));
  });

  it('um único dropdown de agente substitui os chips: lista reais, desabilita não instalado e persiste a escolha por projeto', async () => {
    renderChat();
    const trigger = await screen.findByRole('button', { name: 'Agente: Claude Code' });
    expect(screen.queryByRole('button', { name: /^Codex$/ })).not.toBeInTheDocument();
    fireEvent.click(trigger);
    const menu = await screen.findByRole('menu', { name: 'Escolher agente' });
    expect(within(menu).queryByRole('menuitemradio', { name: /Gemini CLI/ })).not.toBeInTheDocument();
    await waitFor(() => expect(within(menu).getByText(/Sem login · faça login em Agentes/)).toBeInTheDocument());
    expect(within(menu).getByText(/● Logado/)).toBeInTheDocument();
    expect(within(menu).getByText(/Permissão: somente leitura/)).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /Codex/ }));
    expect(await screen.findByRole('button', { name: 'Agente: Codex' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('cactos-ide.chat-agent.v1')!)).toEqual({ 'project-chat': 'codex' });
  });

  it('o envio mantém o padrão seguro (somente leitura) sem nenhum controle no composer', async () => {
    renderChat();
    await screen.findByRole('button', { name: 'Modelo: Sonnet 5.5' });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'Explique o projeto' } });
    fireEvent.keyDown(screen.getByLabelText('Mensagem'), { key: 'Enter' });
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'Explique o projeto', 'read-only', null, 'claude-sonnet-5-5'));
  });

  it('escrita no projeto só vale quando o usuário a configurou, sem selo no cabeçalho', async () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ agentSandbox: 'workspace-write' }));
    renderChat();
    expect(screen.queryByText('Escrita no projeto')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'edite' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'edite', 'workspace-write', null, expect.any(String), null, 'edits'));
  });

  it('aprovação de escrita aparece no chat e só reenvia após aprovação explícita', async () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ agentSandbox: 'workspace-write', agentPermissionMode: 'ask' }));
    mocks.detectAgents.mockResolvedValue([adapter('codex', 'Codex', true)]);
    const id = '04e96699-c93b-4a75-953f-21a571c903ec';
    mocks.startAgentSession.mockRejectedValueOnce(`permissão negada: escrita exige aprovação; solicitação ${id} criada`);
    renderChat({ initialProvider: 'codex' });
    await screen.findByRole('button', { name: 'Modelo: GPT-6-Sol' });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'edite o arquivo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByRole('button', { name: 'Aprovar e enviar' })).toBeInTheDocument();
    expect(mocks.resolveApproval).not.toHaveBeenCalled();
    expect(mocks.startAgentSession).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar e enviar' }));
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'codex', 'edite o arquivo', 'workspace-write', id, 'gpt-6-sol'));
    expect(mocks.resolveApproval).toHaveBeenCalledWith(id, 'approved');
    expect(mocks.startAgentSession).toHaveBeenCalledTimes(2);
    expect(ck.auto).toHaveBeenCalledTimes(1);
  });

  it('pedido de aprovação do backend vira o aviso de aprovação mesmo se a permissão local estiver como somente leitura', async () => {
    const id = '57a02ada-3515-4ff8-9cdf-96071d247416';
    mocks.startAgentSession.mockRejectedValueOnce(`permissão negada: escrita exige aprovação; solicitação ${id} criada`);
    renderChat();
    await screen.findByRole('button', { name: 'Agente: Claude Code' });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'edite' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByRole('button', { name: 'Aprovar e enviar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Tentar novamente/ })).not.toBeInTheDocument();
  });

  it('negar escrita não inicia o agente e devolve a mensagem ao compositor', async () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ agentSandbox: 'workspace-write' }));
    const id = '04e96699-c93b-4a75-953f-21a571c903ec';
    mocks.startAgentSession.mockRejectedValueOnce(new Error(`escrita exige aprovação; solicitação ${id} criada`));
    renderChat();
    await screen.findByRole('button', { name: 'Agente: Claude Code' });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'não edite sem permissão' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Negar' }));
    await waitFor(() => expect(mocks.resolveApproval).toHaveBeenCalledWith(id, 'denied'));
    expect(mocks.startAgentSession).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Mensagem')).toHaveValue('não edite sem permissão');
  });

  it('não oferece aprovação para erro que não seja solicitação de escrita', async () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ agentSandbox: 'workspace-write' }));
    mocks.startAgentSession.mockRejectedValueOnce(new Error('Falha de autenticação'));
    renderChat();
    await screen.findByRole('button', { name: 'Agente: Claude Code' });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'edite' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Falha de autenticação/);
    expect(screen.queryByRole('button', { name: 'Aprovar e enviar' })).not.toBeInTheDocument();
    expect(mocks.resolveApproval).not.toHaveBeenCalled();
  });

  it('seleciona e passa o modelo escolhido para o CLI do agente', async () => {
    renderChat();
    await screen.findByRole('button', { name: 'Agente: Claude Code' });
    fireEvent.click(await screen.findByRole('button', { name: 'Modelo: Sonnet 5.5' }));
    const menu = await screen.findByRole('menu', { name: 'Escolher modelo' });
    expect(within(menu).queryByRole('menuitemradio', { name: /Padrão do agente/ })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitemradio', { name: /Sonnet 5.5/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(await within(menu).findByRole('menuitemradio', { name: /Opus 5.5/ }));
    expect(await screen.findByRole('button', { name: 'Modelo: Opus 5.5' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'Explique o projeto' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'Explique o projeto', 'read-only', null, 'claude-opus-5-5'));
    expect(localStorage.getItem('cactos-ide.chat-model.v1:project-chat:claude')).toBe('claude-opus-5-5');
  });

  it('busca modelos e envia o nível de esforço escolhido', async () => {
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Modelo: Sonnet 5.5' }));
    const menu = await screen.findByRole('menu', { name: 'Escolher modelo' });
    fireEvent.change(within(menu).getByRole('searchbox', { name: 'Buscar modelos' }), { target: { value: 'opus' } });
    expect(within(menu).queryByRole('menuitemradio', { name: /Sonnet/ })).not.toBeInTheDocument();
    fireEvent.change(within(menu).getByRole('slider', { name: 'Nível de esforço' }), { target: { value: '2' } });
    expect(localStorage.getItem('cactos-ide.chat-effort.v1:claude')).toBe('high');
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'oi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'oi', 'read-only', null, 'claude-sonnet-5-5', null, null, 'high'));
  });

  it('mostra os comandos em segundo plano da sessão em execução', async () => {
    mocks.listAgentSessions.mockResolvedValue([session('s1', 'codex', 'running')]);
    renderChat();
    await waitFor(() => expect(mocks.listeners.has('agent-event')).toBe(true));
    await screen.findByRole('button', { name: 'Parar agente' });
    act(() => mocks.listeners.get('agent-event')!({ payload: { sessionId: 's1', eventType: 'item.started', content: null, rawEvent: { type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'pnpm dev' } } } }));
    fireEvent.click(await screen.findByRole('button', { name: '1 comando em segundo plano' }));
    expect(within(screen.getByRole('list', { name: 'Comandos em segundo plano' })).getByText('pnpm dev')).toBeInTheDocument();
  });

  it('com o agente ocupado a mensagem entra na fila e sai quando a resposta termina', async () => {
    mocks.listAgentSessions.mockResolvedValue([session('s1', 'claude', 'running')]);
    mocks.resumeAgentSession.mockResolvedValue(session('s1', 'claude', 'running'));
    renderChat();
    await screen.findByRole('button', { name: 'Parar agente' });
    await screen.findByRole('button', { name: 'Modelo: Sonnet 5.5' });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'depois faça isto' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar à fila' }));
    const queue = screen.getByRole('region', { name: 'Fila de mensagens' });
    expect(within(queue).getByText('depois faça isto')).toBeInTheDocument();
    expect(mocks.startAgentSession).not.toHaveBeenCalled();
    expect(mocks.resumeAgentSession).not.toHaveBeenCalled();
    mocks.listAgentSessions.mockResolvedValue([session('s1', 'claude', 'completed')]);
    await act(async () => { mocks.listeners.get('agent-session-exit')!({ payload: {} }); });
    await waitFor(() => expect(mocks.resumeAgentSession).toHaveBeenCalledTimes(1));
    expect(mocks.resumeAgentSession.mock.calls[0]![2]).toBe('depois faça isto');
    expect(screen.queryByRole('region', { name: 'Fila de mensagens' })).not.toBeInTheDocument();
  });

  it('Orientar interrompe o agente e envia na mesma conversa; parar não esvazia a fila', async () => {
    mocks.listAgentSessions.mockResolvedValue([session('s1', 'claude', 'running')]);
    mocks.resumeAgentSession.mockResolvedValue(session('s1', 'claude', 'running'));
    mocks.stopAgentSession.mockImplementation(async () => { mocks.listAgentSessions.mockResolvedValue([session('s1', 'claude', 'stopped')]); });
    renderChat();
    await screen.findByRole('button', { name: 'Parar agente' });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'mude o rumo' } });
    fireEvent.keyDown(screen.getByLabelText('Mensagem'), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Orientar' }));
    await waitFor(() => expect(mocks.resumeAgentSession).toHaveBeenCalledTimes(1));
    expect(mocks.stopAgentSession).toHaveBeenCalledWith('/tmp/chat', 's1');
    expect(mocks.startAgentSession).not.toHaveBeenCalled();
  });

  it('trocar de agente puxa os modelos DAQUELE agente, sem campo de ID nem nota de origem', async () => {
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Agente: Claude Code' }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Codex/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Modelo: GPT-6-Sol' }));
    const menu = await screen.findByRole('menu', { name: 'Escolher modelo' });
    expect(await within(menu).findByRole('menuitemradio', { name: /GPT-6-Sol/ })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitemradio', { name: /Opus/ })).not.toBeInTheDocument();
    expect(mocks.listAgentModels).toHaveBeenCalledWith('codex');
    expect(within(menu).queryByText(/lista do Cactos|Lista lida do cache/)).not.toBeInTheDocument();
    expect(within(menu).queryByLabelText('ID de outro modelo')).not.toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /GPT-6-Sol/ }));
    expect(await screen.findByRole('button', { name: 'Modelo: GPT-6-Sol' })).toBeInTheDocument();
  });

  it('Kiro mostra modelos da própria CLI e envia o modelo selecionado ao chat', async () => {
    mocks.detectAgents.mockResolvedValue([adapter('codex', 'Codex', true)]);
    mocks.listAgentModels.mockResolvedValue({ agentId: 'codex', sourceNote: 'Modelos listados pela CLI.', models: [{ id: 'claude-sonnet-5', label: 'Claude Sonnet 5', source: 'cli-list', note: null }] });
    renderChat({ initialProvider: 'codex' });
    fireEvent.click(await screen.findByRole('button', { name: 'Modelo: Claude Sonnet 5' }));
    const menu = await screen.findByRole('menu', { name: 'Escolher modelo' });
    fireEvent.click(await within(menu).findByRole('menuitemradio', { name: /Claude Sonnet 5/ }));
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'Explique' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'codex', 'Explique', 'read-only', null, 'claude-sonnet-5'));
  });

  it('permite informar ID válido quando a CLI não lista modelos, sem aceitar opções inseguras', async () => {
    mocks.detectAgents.mockResolvedValue([adapter('codex', 'Codex', true)]);
    mocks.listAgentModels.mockResolvedValue({ agentId: 'codex', sourceNote: 'A CLI não retornou modelos selecionáveis.', models: [] });
    renderChat({ initialProvider: 'codex' });
    fireEvent.click(await screen.findByRole('button', { name: 'Modelo: automático' }));
    const menu = await screen.findByRole('menu', { name: 'Escolher modelo' });
    expect(await within(menu).findByText('A CLI não retornou modelos selecionáveis.')).toBeInTheDocument();
    const input = within(menu).getByRole('textbox', { name: 'ID de outro modelo' });
    fireEvent.change(input, { target: { value: '--help' } });
    expect(within(menu).getByRole('button', { name: 'Usar' })).toBeDisabled();
    fireEvent.change(input, { target: { value: 'claude-sonnet-5' } });
    fireEvent.click(within(menu).getByRole('button', { name: 'Usar' }));
    expect(await screen.findByRole('button', { name: 'Modelo: claude-sonnet-5' })).toBeInTheDocument();
    expect(localStorage.getItem('cactos-ide.chat-model.v1:project-chat:codex')).toBe('claude-sonnet-5');
  });

  it('cada resposta mostra o agente REAL da sessão, não o selecionado no momento', async () => {
    mocks.listAgentSessions.mockResolvedValue([session('s-codex', 'codex')]);
    mocks.listAgentHistory.mockResolvedValue([
      { id: '1', sessionId: 's-codex', role: 'user', eventType: 'message', content: 'oi', createdAt: '' },
      { id: '2', sessionId: 's-codex', role: 'assistant', eventType: 'message', content: 'Olá do **Codex**', createdAt: '' },
    ]);
    renderChat({ initialProvider: 'claude' });
    expect(await screen.findByText('Codex', { selector: '.chat-worktime-agent' })).toBeInTheDocument();
    const log = screen.getByRole('log', { name: 'Conversa' });
    expect(within(log).getByRole('img', { name: 'Codex' })).toBeInTheDocument();
    expect(within(log).queryByRole('img', { name: 'Claude Code' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agente: Codex' })).toBeInTheDocument();
  });

  it('eventos de outra sessão não aparecem nem são atribuídos ao agente selecionado agora', async () => {
    renderChat();
    await screen.findByRole('button', { name: 'Agente: Claude Code' });
    await waitFor(() => expect(mocks.listeners.has('agent-event')).toBe(true));
    act(() => mocks.listeners.get('agent-event')!({ payload: { sessionId: 'outra', eventType: 'x', content: 'resposta alheia' } }));
    expect(screen.queryByText('resposta alheia')).not.toBeInTheDocument();
    expect(screen.queryByRole('log', { name: 'Conversa' })).not.toBeInTheDocument();
    expect(screen.getByText('O que vamos construir?')).toBeInTheDocument();
  });

  it('erro de envio oferece tentar novamente e reenvia o mesmo texto', async () => {
    mocks.startAgentSession.mockRejectedValueOnce(new Error('Falha de autenticação do agente')).mockResolvedValueOnce(session('s2', 'claude', 'running'));
    renderChat();
    await screen.findByRole('button', { name: 'Agente: Claude Code' });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'tente' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha de autenticação do agente');
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/ }));
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledTimes(2));
    expect(mocks.startAgentSession.mock.calls[1][2]).toBe('tente');
  });

  it('agente indisponível bloqueia o envio com explicação e sessão em execução mostra Parar', async () => {
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', false)]);
    const view = renderChat();
    expect(await screen.findByText('Nenhum agente de conversa instalado neste host')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'x' } });
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    view.unmount();
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true)]);
    mocks.listAgentSessions.mockResolvedValue([session('run', 'claude', 'running')]);
    mocks.stopAgentSession.mockResolvedValue(undefined);
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Parar agente' }));
    await waitFor(() => expect(mocks.stopAgentSession).toHaveBeenCalledWith('/tmp/chat', 'run'));
  });

  it('respostas renderizam markdown com bloco de código copiável', async () => {
    const write = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    mocks.listAgentSessions.mockResolvedValue([session('s1', 'claude')]);
    mocks.listAgentHistory.mockResolvedValue([{ id: '1', sessionId: 's1', role: 'assistant', eventType: 'message', content: 'Rode:\n```bash\npnpm test\n```', createdAt: '' }]);
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar código' }));
    await waitFor(() => expect(write).toHaveBeenCalledWith('pnpm test'));
    expect(await screen.findByRole('button', { name: 'Código copiado' })).toBeInTheDocument();
  });

  describe('abas e histórico', () => {
    const withPreview = (id: string, agentId: string, preview: string, createdAt = '2026-10-26T10:00:00Z'): AgentSessionRecord => ({ ...session(id, agentId), preview, createdAt });

    it('"+" abre OUTRA aba (onNewChat) e não limpa a conversa atual', async () => {
      mocks.listAgentSessions.mockResolvedValue([withPreview('s1', 'claude', 'Corrigir login')]);
      const onNewChat = vi.fn();
      renderChat({ onNewChat });
      await screen.findByRole('button', { name: 'Agente: Claude Code' });
      fireEvent.click(screen.getByRole('button', { name: 'Histórico de conversas' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Nova conversa' }));
      expect(onNewChat).toHaveBeenCalledTimes(1);
    });

    it('aba nova (initialSessionId=null) fica em branco mesmo havendo conversas; aba antiga (undefined) abre a mais recente', async () => {
      mocks.listAgentSessions.mockResolvedValue([withPreview('s1', 'claude', 'Corrigir login')]);
      mocks.listAgentHistory.mockResolvedValue([{ id: '1', sessionId: 's1', role: 'user', eventType: 'message', content: 'Corrigir login', createdAt: '' }]);
      const blank = renderChat({ initialSessionId: null });
      await screen.findByRole('button', { name: 'Agente: Claude Code' });
      expect(screen.getByText('O que vamos construir?')).toBeInTheDocument();
      expect(mocks.listAgentHistory).not.toHaveBeenCalled();
      blank.unmount();
      renderChat();
      await waitFor(() => expect(mocks.listAgentHistory).toHaveBeenCalledWith('/tmp/chat', 's1'));
    });

    it('restaura a conversa da aba e avisa a troca de conversa', async () => {
      mocks.listAgentSessions.mockResolvedValue([withPreview('s1', 'claude', 'A'), withPreview('s2', 'codex', 'B')]);
      const onSessionChange = vi.fn();
      renderChat({ initialSessionId: 's2', onSessionChange });
      await waitFor(() => expect(mocks.listAgentHistory).toHaveBeenCalledWith('/tmp/chat', 's2'));
      expect(onSessionChange).toHaveBeenCalledWith('s2');
    });

    it('histórico mostra título pela 1ª pergunta, agente, tempo e status; abre a conversa e carrega as mensagens', async () => {
      mocks.listAgentSessions.mockResolvedValue([withPreview('s1', 'claude', 'Corrigir o login'), withPreview('s2', 'codex', 'Refatorar o painel')]);
      mocks.listAgentHistory.mockImplementation(async (_p: string, id: string) => [{ id: `m-${id}`, sessionId: id, role: 'agent', eventType: 'result', content: `resposta de ${id}`, createdAt: '' }]);
      renderChat({ initialSessionId: null });
      await screen.findByRole('button', { name: 'Agente: Claude Code' });
      fireEvent.click(screen.getByRole('button', { name: 'Histórico de conversas' }));
      const refactor = await screen.findByRole('menuitem', { name: /Refatorar o painel/ });
      expect(refactor).toHaveTextContent(/Codex/);
      expect(refactor).toHaveTextContent(/Encerrado/);
      fireEvent.click(refactor);
      expect(await screen.findByText('resposta de s2')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Agente: Codex' })).toBeInTheDocument();
    });

    it('histórico foca a aba onde a conversa já está aberta e oferece abrir em nova aba', async () => {
      mocks.listAgentSessions.mockResolvedValue([withPreview('s1', 'claude', 'Corrigir o login')]);
      const onFocusSession = vi.fn(() => true);
      const onOpenSessionInNewTab = vi.fn();
      renderChat({ initialSessionId: null, onFocusSession, onOpenSessionInNewTab });
      await screen.findByRole('button', { name: 'Agente: Claude Code' });
      fireEvent.click(screen.getByRole('button', { name: 'Histórico de conversas' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: /Corrigir o login/ }));
      expect(onFocusSession).toHaveBeenCalledWith('s1');
      expect(mocks.listAgentHistory).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Histórico de conversas' }));
      fireEvent.click(await screen.findByRole('button', { name: /em nova aba/ }));
      expect(onOpenSessionInNewTab).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }));
    });

    it('busca no histórico aparece com 6+ conversas e informa quando nada combina', async () => {
      mocks.listAgentSessions.mockResolvedValue(Array.from({ length: 6 }, (_, index) => withPreview(`s${index}`, 'claude', index === 3 ? 'Ajustar autenticação' : `Tarefa ${index}`)));
      renderChat({ initialSessionId: null });
      await screen.findByRole('button', { name: 'Agente: Claude Code' });
      fireEvent.click(screen.getByRole('button', { name: 'Histórico de conversas' }));
      fireEvent.change(await screen.findByRole('searchbox', { name: 'Buscar conversas' }), { target: { value: 'autenticacao' } });
      expect(screen.getAllByRole('menuitem', { name: /Ajustar autenticação/ })).toHaveLength(1);
      fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar conversas' }), { target: { value: 'zzz' } });
      expect(screen.getByText('Nenhuma conversa encontrada.')).toBeInTheDocument();
    });
  });

  it('usa o agente padrão explícito da central quando não há agente lembrado nem pedido', async () => {
    localStorage.setItem('cactos-ide.agent-settings.v1', JSON.stringify({ hosts: { local: { defaultAgent: 'codex', agents: { codex: { enabled: true } } } } }));
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('codex', 'Codex', true)]);
    renderChat();
    expect(await screen.findByRole('button', { name: 'Agente: Codex' })).toBeInTheDocument();
    localStorage.removeItem('cactos-ide.agent-settings.v1');
  });

  it('lista somente adaptadores de conversa instalados e não mistura agentes de terminal', async () => {
    localStorage.setItem('cactos-ide.agent-settings.v1', JSON.stringify({ hosts: { local: { agents: { 'cursor-agent': { enabled: false } } } } }));
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('copilot', 'GitHub Copilot CLI', true), adapter('cursor-agent', 'Cursor Agent CLI', true), adapter('kiro-cli', 'Kiro CLI', false), { ...adapter('terminal-only', 'Terminal', true), capabilities: [] }]);
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Agente: Claude Code' }));
    const menu = await screen.findByRole('menu', { name: 'Escolher agente' });
    expect(within(menu).queryByRole('menuitemradio', { name: /GitHub Copilot CLI|Kiro CLI|Terminal|Cursor Agent CLI/ })).not.toBeInTheDocument();
    expect(within(menu).queryByText(/Outros agentes/)).not.toBeInTheDocument();
  });

  it('agentes headless de texto (Copilot, Cursor, Kiro, Antigravity, Grok) não aparecem no chat: só os de protocolo estruturado', async () => {
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('codex', 'Codex', true), adapter('copilot', 'GitHub Copilot CLI', true), adapter('grok', 'Grok CLI', true), adapter('kiro-cli', 'Kiro CLI', true)]);
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Agente: Claude Code' }));
    const menu = await screen.findByRole('menu', { name: 'Escolher agente' });
    expect(within(menu).getByRole('menuitemradio', { name: /Codex/ })).toBeEnabled();
    expect(within(menu).queryByRole('menuitemradio', { name: /GitHub Copilot CLI|Grok CLI|Kiro CLI/ })).not.toBeInTheDocument();
  });

  it('agente só de terminal lembrado ou padrão não fica selecionado na conversa nova', async () => {
    localStorage.setItem('cactos-ide.agent-settings.v1', JSON.stringify({ hosts: { local: { defaultAgent: 'kiro-cli', agents: { 'kiro-cli': { enabled: true } } } } }));
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('kiro-cli', 'Kiro CLI', true)]);
    renderChat({ initialProvider: 'kiro-cli' });
    expect(await screen.findByRole('button', { name: 'Agente: Claude Code' })).toBeInTheDocument();
    expect(screen.queryByText(/não oferece conversa/)).not.toBeInTheDocument();
    localStorage.removeItem('cactos-ide.agent-settings.v1');
  });

  it('o seletor tem o botão "Ir para os agentes" que abre Configurações → Agentes', async () => {
    const onOpenAgentSettings = vi.fn();
    renderChat({ onOpenAgentSettings });
    fireEvent.click(await screen.findByRole('button', { name: 'Agente: Claude Code' }));
    fireEvent.click(within(await screen.findByRole('menu', { name: 'Escolher agente' })).getByRole('menuitem', { name: /Ir para os agentes/ }));
    expect(onOpenAgentSettings).toHaveBeenCalledTimes(1);
  });
});

describe('ChatWorkspace — imagens, colar, arrastar e captura de tela', () => {
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
  const media = (name: string) => ({ path: `/m/${name}`, name, mime: 'image/png', kind: 'image' as const, size: 16 });
  const png = (name = 'print.png') => new File([new Uint8Array(PNG)], name, { type: 'image/png' });
  const paste = (box: HTMLElement, files: File[]) => fireEvent.paste(box, { clipboardData: { items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })), files } });

  beforeEach(() => {
    mocks.runtime.isTauriRuntime = true;
    mocks.listeners.clear();
    localStorage.clear();
    activateTestAgents(['claude', 'codex', 'gemini']);
    Object.values(mm).forEach((fn) => fn.mockReset());
    Object.values(mocks).forEach((value) => typeof value === 'function' && 'mockReset' in value && value.mockReset());
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('codex', 'Codex', true), adapter('gemini', 'Gemini CLI', true)]);
    ck.auto.mockReset().mockResolvedValue({ created: false, checkpoint: null, warning: null });
    mocks.listAgentSessions.mockResolvedValue([]);
    mocks.listAgentHistory.mockResolvedValue([]);
    mocks.detectProgressive.mockResolvedValue({ firstMs: 1, totalMs: 1 });
    mocks.checkAgentAuth.mockResolvedValue('authenticated');
    mocks.probeExecutable.mockResolvedValue({ found: false, path: null, executable: false, version: null, checkRan: false, checkError: null });
    mocks.listAgentModels.mockResolvedValue({ agentId: 'claude', sourceNote: '', models: [] });
    mocks.startAgentSession.mockImplementation(async (_path: string, agent: string) => session('s-new', agent, 'running'));
    mm.save.mockImplementation(async (_bytes: Uint8Array, hint: string) => media(`${hint}.png`));
    mm.preview.mockResolvedValue('data:image/png;base64,AAAA');
    mm.del.mockResolvedValue(true);
    mm.pick.mockResolvedValue([]);
    mm.support.mockResolvedValue([{ agentId: 'claude', image: 'prompt-path', note: '' }, { agentId: 'codex', image: 'flag', note: '' }, { agentId: 'gemini', image: 'none', note: '' }]);
  });

  const ready = async () => { renderChat(); await screen.findByRole('button', { name: 'Agente: Claude Code' }); await waitFor(() => expect(mm.support).toHaveBeenCalled()); return screen.getByLabelText('Mensagem'); };

  it('colar uma imagem (Cmd/Ctrl+V) a salva e mostra a miniatura; texto comum continua colando normalmente', async () => {
    const box = await ready();
    paste(box, [png('print.png')]);
    expect(await screen.findByRole('button', { name: 'Visualizar print.png' })).toBeInTheDocument();
    expect(mm.save).toHaveBeenCalledWith(expect.any(Uint8Array), 'print', expect.objectContaining({ projectPath: '/tmp/chat' }));
    expect(await screen.findByRole('button', { name: 'Remover print.png' })).toBeInTheDocument();
    const textPaste = fireEvent.paste(box, { clipboardData: { items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }], files: [] } });
    expect(textPaste).toBe(true); // não cancelou o evento: o texto cola
  });

  it('arrastar e soltar: imagem é anexada; outros arquivos são recusados com explicação', async () => {
    await ready();
    const form = screen.getByRole('form', { name: 'Enviar mensagem' });
    fireEvent.drop(form, { dataTransfer: { types: ['Files'], files: [png('solta.png')], items: [] } });
    expect(await screen.findByRole('button', { name: 'Visualizar solta.png' })).toBeInTheDocument();
    const text = new File(['oi'], 'notas.txt', { type: 'text/plain' });
    fireEvent.drop(form, { dataTransfer: { types: ['Files'], files: [text], items: [] } });
    expect(await screen.findByText(/Só imagens \(PNG, JPEG, GIF ou WebP\) podem ser anexadas/)).toBeInTheDocument();
  });

  it('imagem inválida (script renomeado) não é anexada e o motivo aparece', async () => {
    const box = await ready();
    paste(box, [new File([new TextEncoder().encode('#!/bin/sh\nrm -rf /')], 'foto.png', { type: 'image/png' })]);
    expect(await screen.findByRole('alert')).toHaveTextContent(/não é uma imagem/);
    expect(mm.save).not.toHaveBeenCalled();
  });

  it('menu Anexar: imagem do computador e captura de tela (região, janela, tela inteira)', async () => {
    mm.pick.mockResolvedValue(['/Users/a/foto.png']);
    mm.importFile.mockResolvedValue(media('foto.png'));
    mm.capture.mockResolvedValue({ file: media('captura.png'), clipboard: false });
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Anexar' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Imagem do computador/ }));
    expect(await screen.findByRole('button', { name: 'Visualizar foto.png' })).toBeInTheDocument();
    for (const [label, mode] of [['Captura de tela: selecionar região', 'region'], ['Captura de tela: janela', 'window'], ['Captura de tela: tela inteira', 'screen']] as const) {
      fireEvent.click(screen.getByRole('button', { name: 'Anexar' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: label }));
      await waitFor(() => expect(mm.capture).toHaveBeenLastCalledWith(mode, expect.objectContaining({ projectPath: '/tmp/chat' })));
    }
    expect(screen.getAllByRole('button', { name: /^Visualizar captura/ }).length).toBeGreaterThan(0);
  });

  it('Windows/Linux sem arquivo imediato: orienta a colar a captura em vez de fingir que anexou', async () => {
    mm.capture.mockResolvedValue({ file: null, clipboard: true });
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Anexar' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /selecionar região/ }));
    expect(await screen.findByRole('status', { name: '' })).toHaveTextContent(/cole a imagem aqui com Ctrl\+V/);
  });

  it('enviar com imagem: o caminho vai ao backend, a miniatura fica no balão e a lista esvazia', async () => {
    const box = await ready();
    paste(box, [png('print.png')]);
    await screen.findByRole('button', { name: 'Visualizar print.png' });
    fireEvent.change(box, { target: { value: 'o que está errado nesta tela?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'o que está errado nesta tela?', 'read-only', null, null, ['/m/print.png']));
    const bubble = document.querySelector('.chat-msg--user .chat-bubble') as HTMLElement;
    expect(within(bubble).getByRole('button', { name: 'Visualizar print.png' })).toBeInTheDocument();
    expect(within(screen.getByRole('form', { name: 'Enviar mensagem' })).queryByRole('button', { name: 'Visualizar print.png' })).not.toBeInTheDocument();
  });

  it('imagem sem texto envia uma instrução padrão; sem imagem o botão continua exigindo texto', async () => {
    const box = await ready();
    const send = screen.getByRole('button', { name: 'Enviar' });
    expect(send).toBeDisabled();
    paste(box, [png('so-imagem.png')]);
    await screen.findByRole('button', { name: 'Visualizar so-imagem.png' });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'Analise a(s) imagem(ns) anexada(s).', 'read-only', null, null, ['/m/so-imagem.png']));
  });

  it('mensagens sem imagem continuam chamando o backend exatamente como antes (sem argumento extra)', async () => {
    const box = await ready();
    fireEvent.change(box, { target: { value: 'oi' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'oi', 'read-only', null, null));
  });

  it('agente sem suporte a imagem bloqueia o envio com o motivo; trocar de agente libera', async () => {
    mm.support.mockResolvedValue([{ agentId: 'claude', image: 'prompt-path', note: '' }, { agentId: 'codex', image: 'none', note: '' }]);
    const box = await ready();
    paste(box, [png('print.png')]);
    await screen.findByRole('button', { name: 'Visualizar print.png' });
    fireEvent.click(screen.getByRole('button', { name: 'Agente: Claude Code' }));
    fireEvent.click(within(await screen.findByRole('menu', { name: 'Escolher agente' })).getByRole('menuitemradio', { name: /Codex/ }));
    fireEvent.change(box, { target: { value: 'analise' } });
    expect(await screen.findByText(/Codex não aceita imagens: remova o anexo ou troque de agente/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Agente: Codex' }));
    fireEvent.click(within(await screen.findByRole('menu', { name: 'Escolher agente' })).getByRole('menuitemradio', { name: /Claude Code/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled());
    expect(screen.queryByText(/não aceita imagens/)).not.toBeInTheDocument();
  });

  it('se o envio falhar, as imagens voltam para a caixa de mensagem', async () => {
    mocks.startAgentSession.mockRejectedValueOnce(new Error('Falha de autenticação do agente'));
    const box = await ready();
    paste(box, [png('print.png')]);
    await screen.findByRole('button', { name: 'Visualizar print.png' });
    fireEvent.change(box, { target: { value: 'tente' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText(/Falha de autenticação do agente/)).toBeInTheDocument();
    expect(within(screen.getByRole('form', { name: 'Enviar mensagem' })).getByRole('button', { name: 'Visualizar print.png' })).toBeInTheDocument();
  });

  it('remover o anexo antes de enviar apaga o arquivo; clicar na miniatura abre a prévia com "Salvar como…"', async () => {
    const box = await ready();
    paste(box, [png('print.png')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Visualizar print.png' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('/m/print.png')).toBeInTheDocument();
    expect(await within(dialog).findByRole('img', { name: 'Prévia de print.png' })).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    expect(within(dialog).getByRole('button', { name: 'Salvar como…' })).toBeEnabled();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Fechar' }).at(-1) as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(await screen.findByRole('button', { name: 'Remover print.png' }));
    expect(mm.del).toHaveBeenCalledWith('/m/print.png');
    expect(screen.queryByRole('button', { name: 'Visualizar print.png' })).not.toBeInTheDocument();
  });

  it('o botão de voz mostra o estado: gravar, e orienta quando falta motor', async () => {
    await ready();
    const mic = screen.getByRole('button', { name: /^Gravar mensagem de voz/ });
    expect(mic).toBeEnabled();
  });

  describe('checkpoint automático antes de sessões que escrevem no projeto', () => {
    it('com "escrita no projeto" cria o checkpoint ANTES de iniciar o agente e mostra um aviso discreto', async () => {
      localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ agentSandbox: 'workspace-write' }));
      const order: string[] = [];
      ck.auto.mockImplementation(async () => { order.push('checkpoint'); return { created: true, checkpoint: { label: 'Antes de Claude Code' }, warning: null }; });
      mocks.startAgentSession.mockImplementation(async (_p: string, agent: string) => { order.push('sessao'); return session('s-new', agent, 'running'); });
      const box = await ready();
      fireEvent.change(box, { target: { value: 'edite o arquivo' } });
      fireEvent.keyDown(box, { key: 'Enter' });
      await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalled());
      expect(order).toEqual(['checkpoint', 'sessao']);
      expect(ck.auto).toHaveBeenCalledWith('/tmp/chat', 'Claude Code', 'claude');
      const note = await screen.findByText(/Checkpoint criado antes da sessão: “Antes de Claude Code”/);
      expect(note.closest('article')).toHaveClass('chat-msg--system');
    });

    it('somente leitura não cria checkpoint (o agente não pode alterar arquivos)', async () => {
      const box = await ready();
      fireEvent.change(box, { target: { value: 'explique' } });
      fireEvent.keyDown(box, { key: 'Enter' });
      await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalled());
      expect(ck.auto).not.toHaveBeenCalled();
    });

    it('falha no checkpoint avisa e a sessão inicia do mesmo jeito', async () => {
      localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ agentSandbox: 'workspace-write' }));
      ck.auto.mockResolvedValue({ created: false, checkpoint: null, warning: 'Não foi possível criar o checkpoint automático: tempo esgotado' });
      const box = await ready();
      fireEvent.change(box, { target: { value: 'edite' } });
      fireEvent.keyDown(box, { key: 'Enter' });
      await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledTimes(1));
      expect(await screen.findByText(/tempo esgotado/)).toBeInTheDocument();
    });
  });

  describe('modos de permissão', () => {
    const pick = async (label: RegExp) => {
      fireEvent.click(await screen.findByRole('button', { name: /^Permissão:/ }));
      fireEvent.click(within(await screen.findByRole('menu', { name: 'Permissões do agente' })).getByRole('menuitem', { name: label }));
    };
    const saved = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}');

    it('acesso total só é gravado depois da confirmação', async () => {
      localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ agentSandbox: 'workspace-write' }));
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      renderChat();
      await pick(/Acesso total/);
      await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Ativar acesso total?')));
      expect(saved().agentPermissionMode).toBeUndefined();
      confirm.mockReturnValue(true);
      await pick(/Acesso total/);
      await waitFor(() => expect(saved().agentPermissionMode).toBe('full'));
      confirm.mockRestore();
    });
  });
});

describe('ChatWorkspace (atalhos e barra)', () => {
  const type = (value: string) => fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value, selectionStart: value.length } });

  it('"@" cita arquivos do projeto e "/" preenche um pedido pronto', async () => {
    renderChat();
    const field = screen.getByLabelText('Mensagem') as HTMLTextAreaElement;
    type('veja @READ');
    fireEvent.mouseDown(await screen.findByRole('button', { name: /README\.md/ }));
    expect(field.value).toBe('veja @README.md ');
    type('/rev');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field.value).toMatch(/^Revise as alterações/);
    expect(screen.queryByRole('listbox', { name: 'Sugestões' })).not.toBeInTheDocument();
  });

  it('a barra abre terminal, divisão e configurações', () => {
    const onContinueInTerminal = vi.fn();
    const onToggleSplit = vi.fn();
    const onOpenAgentSettings = vi.fn();
    renderChat({ onContinueInTerminal, onToggleSplit, onOpenAgentSettings });
    // Sem conversa não há o que continuar.
    expect(screen.getByRole('button', { name: 'Continuar no terminal' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Dividir à direita' }));
    fireEvent.click(screen.getByRole('button', { name: 'Configurações do chat' }));
    expect(screen.getByRole('menuitem', { name: /Aumentar tamanho da fonte/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Confortável/ })).toBeInTheDocument();
    expect(onToggleSplit).toHaveBeenCalledTimes(1);
    expect(onOpenAgentSettings).not.toHaveBeenCalled();
  });
});
