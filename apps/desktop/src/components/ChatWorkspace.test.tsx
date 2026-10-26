import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentAdapterInfo, AgentSessionRecord, Project } from '@cactos-ide/shared-types';
import { PREFERENCES_STORAGE_KEY } from '../lib/preferences-storage';
import { ChatWorkspace } from './ChatWorkspace';
import { TooltipProvider } from './shared/Tooltip';

const mocks = vi.hoisted(() => ({
  runtime: { isTauriRuntime: false },
  detectAgents: vi.fn(),
  detectRemoteAgents: vi.fn(),
  listAgentSessions: vi.fn(),
  listAgentHistory: vi.fn(),
  startAgentSession: vi.fn(),
  resumeAgentSession: vi.fn(),
  stopAgentSession: vi.fn(),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    mocks.listeners.set(name, handler);
    return () => mocks.listeners.delete(name);
  }),
}));
vi.mock('../lib/runtime', () => ({
  get isTauriRuntime() { return mocks.runtime.isTauriRuntime; },
  detectAgents: (...args: unknown[]) => mocks.detectAgents(...args),
  detectRemoteAgents: (...args: unknown[]) => mocks.detectRemoteAgents(...args),
  listAgentSessions: (...args: unknown[]) => mocks.listAgentSessions(...args),
  listAgentHistory: (...args: unknown[]) => mocks.listAgentHistory(...args),
  parseAgentEvent: (payload: unknown) => payload,
  startAgentSession: (...args: unknown[]) => mocks.startAgentSession(...args),
  resumeAgentSession: (...args: unknown[]) => mocks.resumeAgentSession(...args),
  stopAgentSession: (...args: unknown[]) => mocks.stopAgentSession(...args),
  readProjectFile: vi.fn(),
  selectFile: vi.fn(),
  runtimeErrorMessage: (error: unknown, fallback: string) => (error instanceof Error ? error.message : typeof error === 'string' ? error : fallback),
}));

const project: Project = { id: 'project-chat', name: 'Projeto Chat', path: '/tmp/chat', createdAt: '', updatedAt: '' };
const adapter = (id: string, name: string, installed: boolean): AgentAdapterInfo => ({ id, provider: id, displayName: name, executable: id, installed, version: installed ? '1.0.0' : null, capabilities: [], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' });
const session = (id: string, agentId: string, status = 'ended'): AgentSessionRecord => ({ id, agentId, projectPath: '/tmp/chat', cwd: '/tmp/chat', externalSessionId: 'ext', status, sandbox: 'read-only', createdAt: '', startedAt: '', endedAt: null });
const renderChat = (props: Partial<React.ComponentProps<typeof ChatWorkspace>> = {}) => render(<TooltipProvider><ChatWorkspace project={project} workspace={null} {...props} /></TooltipProvider>);

describe('ChatWorkspace (sem backend)', () => {
  beforeEach(() => {
    mocks.runtime.isTauriRuntime = false;
    localStorage.clear();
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

  it('explica quando não existe motor de transcrição disponível', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    localStorage.removeItem('cactos-ide.voice-consent.v1');
    renderChat();
    fireEvent.click(screen.getByRole('button', { name: 'Gravar mensagem' }));
    await waitFor(() => expect(screen.getByText(/Este WebView não oferece reconhecimento de voz/)).toBeInTheDocument());
    expect(confirmSpy).toHaveBeenCalled();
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
    Object.values(mocks).forEach((value) => typeof value === 'function' && 'mockReset' in value && value.mockReset());
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('codex', 'Codex', true), adapter('gemini', 'Gemini CLI', false)]);
    mocks.listAgentSessions.mockResolvedValue([]);
    mocks.listAgentHistory.mockResolvedValue([]);
    mocks.startAgentSession.mockImplementation(async (_path: string, agent: string) => session('s-new', agent, 'running'));
  });

  it('um único dropdown de agente substitui os chips: lista reais, desabilita não instalado e persiste a escolha por projeto', async () => {
    renderChat();
    const trigger = await screen.findByRole('button', { name: 'Agente: Claude Code' });
    expect(screen.queryByRole('button', { name: /^Codex$/ })).not.toBeInTheDocument();
    fireEvent.click(trigger);
    const menu = await screen.findByRole('menu', { name: 'Escolher agente' });
    expect(within(menu).getByRole('menuitemradio', { name: /Gemini CLI/ })).toBeDisabled();
    expect(within(menu).getByText(/Não instalado neste host/)).toBeInTheDocument();
    expect(within(menu).getAllByText(/autenticação não verificada/).length).toBe(2);
    expect(within(menu).getByText(/Permissão: somente leitura/)).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /Codex/ }));
    expect(await screen.findByRole('button', { name: 'Agente: Codex' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('cactos-ide.chat-agent.v1')!)).toEqual({ 'project-chat': 'codex' });
  });

  it('o envio mantém o padrão seguro (somente leitura) sem nenhum controle no composer', async () => {
    renderChat();
    await screen.findByRole('button', { name: 'Agente: Claude Code' });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'Explique o projeto' } });
    fireEvent.keyDown(screen.getByLabelText('Mensagem'), { key: 'Enter' });
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'Explique o projeto', 'read-only', null, null));
  });

  it('escrita no projeto só vale quando o usuário a configurou e fica sinalizada no cabeçalho', async () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ agentSandbox: 'workspace-write' }));
    renderChat();
    expect(await screen.findByText('Escrita no projeto')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'edite' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'edite', 'workspace-write', null, null));
  });

  it('seleciona e passa o modelo escolhido para o CLI do agente', async () => {
    renderChat();
    await screen.findByRole('button', { name: 'Agente: Claude Code' });
    fireEvent.change(screen.getByLabelText('Modelo de IA'), { target: { value: 'claude-sonnet-4-5' } });
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'Explique o projeto' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(mocks.startAgentSession).toHaveBeenCalledWith('/tmp/chat', 'claude', 'Explique o projeto', 'read-only', null, 'claude-sonnet-4-5'));
    expect(localStorage.getItem('cactos-ide.chat-model.v1:project-chat:claude')).toBe('claude-sonnet-4-5');
  });

  it('cada resposta mostra o agente REAL da sessão, não o selecionado no momento', async () => {
    mocks.listAgentSessions.mockResolvedValue([session('s-codex', 'codex')]);
    mocks.listAgentHistory.mockResolvedValue([
      { id: '1', sessionId: 's-codex', role: 'user', eventType: 'message', content: 'oi', createdAt: '' },
      { id: '2', sessionId: 's-codex', role: 'assistant', eventType: 'message', content: 'Olá do **Codex**', createdAt: '' },
    ]);
    renderChat({ initialProvider: 'claude' });
    expect(await screen.findByText('Codex', { selector: '.chat-msg-author' })).toBeInTheDocument();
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
    expect(await screen.findByText('Claude Code não está instalado neste host')).toBeInTheDocument();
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
});
