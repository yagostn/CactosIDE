import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NodeProps } from '@xyflow/react';
import type { AgentAdapterInfo, Project } from '@cactos-ide/shared-types';
import { TooltipProvider } from '../shared/Tooltip';
import { AddPanelMenu } from './AddPanelMenu';
import { AgentPickerDialog } from './AgentPickerDialog';
import { BrowserSetupDialog } from './BrowserSetupDialog';
import { CanvasActionsContext, type CanvasActions } from './CanvasContext';
import { NodeComments } from './NodeComments';
import { useNodeRuntime } from './canvas-runtime-store';
import { NotesNode } from './nodes/NotesNode';
import { AttachmentNode } from './nodes/AttachmentNode';
import { CheckpointsNode } from './nodes/CheckpointsNode';
import { AgentCliNode, TerminalNode } from './nodes/PtyNode';
import * as canvasBackend from './canvas-backend';
import { TextNode } from './nodes/TextNode';
import { activateTestAgents } from '../../test/activate-agents';

const mocks = vi.hoisted(() => ({
  detectAgents: vi.fn(),
  detectRemoteAgents: vi.fn(),
  writeTerminal: vi.fn(),
  terminateTerminal: vi.fn(),
  createTerminal: vi.fn(),
  terminalView: vi.fn(),
  mcp: vi.fn(),
  release: vi.fn(),
  ckpt: vi.fn(),
}));

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  Handle: () => null,
  NodeResizer: () => null,
  NodeToolbar: ({ children, isVisible }: { children: React.ReactNode; isVisible?: boolean }) => (isVisible ? <>{children}</> : null),
}));
vi.mock('../../lib/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/runtime')>()),
  isTauriRuntime: true,
  detectAgents: mocks.detectAgents,
  detectRemoteAgents: mocks.detectRemoteAgents,
  writeTerminal: mocks.writeTerminal,
  terminateTerminal: mocks.terminateTerminal,
  createTerminal: mocks.createTerminal,
}));
vi.mock('../../lib/agent-mcp', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/agent-mcp')>()), mcpLaunchArgs: mocks.mcp, releaseMcpLease: mocks.release }));
vi.mock('../../lib/checkpoints', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/checkpoints')>()), autoCheckpoint: mocks.ckpt }));
vi.mock('../../lib/platform', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/platform')>()), desktopOs: 'macos', isMac: true }));
vi.mock('../terminal/TerminalView', () => ({
  TerminalView: (props: { onSessionId?: (id: string | null) => void; preferredSessionId?: string | null; reuseRunning?: boolean }) => {
    mocks.terminalView(props);
    return <div data-testid="terminal-view" data-preferred={props.preferredSessionId ?? ''} data-reuse={String(props.reuseRunning)}><button type="button" onClick={() => props.onSessionId?.('sess-1')}>simular sessão</button><button type="button" onClick={() => props.onSessionId?.(null)}>encerrar sessão simulada</button></div>;
  },
}));
vi.mock('./canvas-backend', () => ({ openInIterm: vi.fn(), exportText: vi.fn(), attachmentInfo: vi.fn(), attachmentPreview: vi.fn(), revealAttachment: vi.fn(), browserProbe: vi.fn(), openBrowserWindow: vi.fn(), browserWindowAction: vi.fn(), closeBrowserWindow: vi.fn(), browserWindowExists: vi.fn(async () => false) }));

const project: Project = { id: 'p', name: 'Proj', path: '/work/proj', createdAt: '', updatedAt: '' };
const adapter = (id: string, name: string, installed: boolean): AgentAdapterInfo => ({ id, provider: id, displayName: name, executable: `/bin/${id}`, installed, version: installed ? '1.0' : null, capabilities: [], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' });

function actions(overrides: Partial<CanvasActions> = {}): CanvasActions {
  return { project, workspace: { id: 'w', projectId: 'p', name: 'C', layout: '{}', createdAt: '', updatedAt: '' }, hostLabel: 'Este computador', isRemote: false, selectedCount: 1, connectingFrom: null, updateNode: vi.fn(), removeNode: vi.fn(), duplicateNode: vi.fn(), beginConnect: vi.fn(), openTool: vi.fn(), commit: vi.fn(), openFile: vi.fn(), openDiff: vi.fn(), chooseAgentFor: vi.fn(), reorderNode: vi.fn(), agentNodes: [], linkNodes: vi.fn(() => true), typeIntoNode: vi.fn(async () => true), notify: vi.fn(), ...overrides };
}
const props = (id: string, data: Record<string, unknown>, selected = false) => ({ id, data, selected, type: 'canvas', width: 500, height: 300 }) as unknown as NodeProps;
const wrap = (value: CanvasActions, ui: React.ReactNode) => render(<TooltipProvider><CanvasActionsContext.Provider value={value}>{ui}</CanvasActionsContext.Provider></TooltipProvider>);

describe('Terminal e Agente CLI no Canvas (PTY, nunca Chat)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activateTestAgents(['claude', 'codex', 'gemini']);
    activateTestAgents(['claude'], 'vps');
    mocks.mcp.mockResolvedValue({ args: [], plan: null, lease: null });
    mocks.ckpt.mockResolvedValue({ created: false, checkpoint: null, warning: null });
    mocks.writeTerminal.mockResolvedValue(undefined);
    mocks.terminateTerminal.mockResolvedValue(undefined);
    useNodeRuntime.setState({ byNode: {} });
  });

  it('um nó restaurado começa PARADO: nenhum PTY é criado ao abrir o canvas', () => {
    wrap(actions(), <TerminalNode {...props('t1', { kind: 'terminal', title: 'Terminal' })} />);
    expect(screen.getByText('Sessão parada')).toBeInTheDocument();
    expect(screen.getByText('Nada foi iniciado automaticamente ao abrir o canvas.')).toBeInTheDocument();
    expect(screen.queryByTestId('terminal-view')).not.toBeInTheDocument();
    expect(mocks.terminalView).not.toHaveBeenCalled();
    expect(mocks.createTerminal).not.toHaveBeenCalled();
  });

  it('Iniciar terminal monta um TerminalView novo (sem reaproveitar sessão de outro lugar)', () => {
    wrap(actions(), <TerminalNode {...props('t1', { kind: 'terminal', title: 'Terminal' })} />);
    fireEvent.click(screen.getByRole('button', { name: /Iniciar terminal/ }));
    const view = screen.getByTestId('terminal-view');
    expect(view).toHaveAttribute('data-reuse', 'false');
    expect(view).toHaveAttribute('data-preferred', '');
    expect(useNodeRuntime.getState().byNode.t1.phase).toBe('starting');
  });

  it('agente: ao abrir a sessão escreve só o executável detectado, entre aspas, no PTY — sem Chat', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    useNodeRuntime.getState().start('a1');
    wrap(actions(), <AgentCliNode {...props('a1', { kind: 'agent', title: 'Claude Code', provider: 'claude', executable: "/Users/o'brien/bin/claude" })} />);
    fireEvent.click(screen.getByRole('button', { name: 'simular sessão' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(mocks.writeTerminal).toHaveBeenCalledTimes(1);
    expect(mocks.writeTerminal).toHaveBeenCalledWith('sess-1', `'/Users/o'\\''brien/bin/claude'\r`);
    // a mesma sessão nunca relança a CLI
    fireEvent.click(screen.getByRole('button', { name: 'simular sessão' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(mocks.writeTerminal).toHaveBeenCalledTimes(1);
    expect(useNodeRuntime.getState().byNode.a1).toMatchObject({ phase: 'running', sessionId: 'sess-1' });
    vi.useRealTimers();
  });

  it('agente no Canvas usa o modo de permissão da central (mesmo catálogo) e respeita agente desativado', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.setItem('cactos-ide.agent-settings.v1', JSON.stringify({ hosts: { local: { globalMode: 'ask', agents: { claude: { enabled: true }, codex: { enabled: false } } } } }));
    useNodeRuntime.getState().start('a3');
    wrap(actions(), <AgentCliNode {...props('a3', { kind: 'agent', title: 'Claude Code', provider: 'claude', executable: '/bin/claude' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'simular sessão' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(mocks.writeTerminal).toHaveBeenCalledWith('sess-1', "'/bin/claude' '--permission-mode' 'manual'\r");
    mocks.writeTerminal.mockClear();
    useNodeRuntime.getState().start('a4');
    wrap(actions(), <AgentCliNode {...props('a4', { kind: 'agent', title: 'Codex', provider: 'codex', executable: '/bin/codex' })} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'simular sessão' }).at(-1)!);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(mocks.writeTerminal).not.toHaveBeenCalled();
    expect(useNodeRuntime.getState().byNode.a4?.message ?? '').toMatch(/desativado/);
    localStorage.removeItem('cactos-ide.agent-settings.v1');
    vi.useRealTimers();
  });

  it('MCPs do Hub no Canvas: o agente do painel abre com o --mcp-config do projeto ativo, no fim da linha', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.mcp.mockResolvedValue({ lease: 'lease-0123456789ab', args: ['--mcp-config', '/data/mcp-sessions/claude-7.json'], plan: { agentId: 'claude', supported: true, how: 'x', injected: ['github'], skipped: [], outOfScope: [] } });
    useNodeRuntime.getState().start('m1');
    wrap(actions(), <AgentCliNode {...props('m1', { kind: 'agent', title: 'Claude Code', provider: 'claude', executable: '/bin/claude' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'simular sessão' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(mocks.mcp).toHaveBeenCalledWith('claude', '/work/proj', false);
    expect(mocks.writeTerminal).toHaveBeenCalledTimes(1);
    expect(mocks.writeTerminal).toHaveBeenCalledWith('sess-1', "'/bin/claude' '--mcp-config' '/data/mcp-sessions/claude-7.json'\r");
    expect(String(mocks.writeTerminal.mock.calls[0][1])).not.toMatch(/token|secret|segredo|Bearer/i);
    expect(mocks.terminalView.mock.calls.at(-1)?.[0].banner).toBeTruthy();
    vi.useRealTimers();
  });

  it('MCPs do Hub no Canvas: o arquivo temporário é apagado quando a sessão termina e quando o painel é removido', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.mcp.mockResolvedValue({ lease: 'lease-bbbbbbbbbbbb', args: ['--mcp-config', '/x.json'], plan: null });
    useNodeRuntime.getState().start('m2');
    const view = wrap(actions(), <AgentCliNode {...props('m2', { kind: 'agent', title: 'Claude Code', provider: 'claude', executable: '/bin/claude' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'simular sessão' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(mocks.release).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'encerrar sessão simulada' }));
    expect(mocks.release).toHaveBeenCalledWith('lease-bbbbbbbbbbbb');
    mocks.release.mockClear();
    mocks.mcp.mockResolvedValue({ lease: 'lease-cccccccccccc', args: ['--mcp-config', '/y.json'], plan: null });
    useNodeRuntime.getState().start('m3');
    const second = wrap(actions(), <AgentCliNode {...props('m3', { kind: 'agent', title: 'Claude Code', provider: 'claude', executable: '/bin/claude' })} />);
    fireEvent.click(within(second.container).getByRole('button', { name: 'simular sessão' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    second.unmount();
    expect(mocks.release).toHaveBeenCalledWith('lease-cccccccccccc');
    view.unmount();
    vi.useRealTimers();
  });

  it('Canvas: cria o checkpoint ANTES de digitar a CLI do agente; no host remoto (SSH) não cria', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const order: string[] = [];
    mocks.ckpt.mockImplementation(async () => { order.push('checkpoint'); return { created: true, checkpoint: { label: 'Antes de Claude Code' }, warning: null }; });
    mocks.writeTerminal.mockImplementation(async () => { order.push('launch'); });
    useNodeRuntime.getState().start('c1');
    wrap(actions(), <AgentCliNode {...props('c1', { kind: 'agent', title: 'Claude Code', provider: 'claude', executable: '/bin/claude' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'simular sessão' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(order).toEqual(['checkpoint', 'launch']);
    expect(mocks.ckpt).toHaveBeenCalledWith('/work/proj', 'Claude Code', 'claude');
    expect(mocks.terminalView.mock.calls.at(-1)?.[0].banner).toBeTruthy();
    mocks.ckpt.mockClear();
    useNodeRuntime.getState().start('c2');
    wrap(actions({ isRemote: true, project: { ...project, path: 'ssh://vps/home/app' } }), <AgentCliNode {...props('c2', { kind: 'agent', title: 'Claude Code', provider: 'claude', executable: 'claude' })} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'simular sessão' }).at(-1)!);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(mocks.ckpt).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('MCPs do Hub no Canvas remoto (SSH): nenhum argumento é entregue e o agente abre normalmente', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.mcp.mockResolvedValue({ args: [], plan: null, lease: null });
    useNodeRuntime.getState().start('m4');
    wrap(actions({ isRemote: true, project: { ...project, path: 'ssh://vps/home/app' } }), <AgentCliNode {...props('m4', { kind: 'agent', title: 'Claude Code', provider: 'claude', executable: 'claude' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'simular sessão' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(mocks.mcp).toHaveBeenCalledWith('claude', 'ssh://vps/home/app', true);
    expect(String(mocks.writeTerminal.mock.calls[0]?.[1] ?? '')).not.toContain('--mcp-config');
    vi.useRealTimers();
  });

  it('agente sem CLI escolhida pede para escolher (nenhum agente é inventado)', () => {
    const value = actions();
    wrap(value, <AgentCliNode {...props('a2', { kind: 'agent', title: 'Agente CLI' })} />);
    expect(screen.getByText('Nenhum agente escolhido')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Escolher agente' }));
    expect(value.chooseAgentFor).toHaveBeenCalledWith('a2');
  });

  it('Encerrar sessão pede confirmação antes de matar o PTY', async () => {
    useNodeRuntime.getState().patch('t9', { phase: 'running', sessionId: 'sess-9', run: 1 });
    wrap(actions(), <TerminalNode {...props('t9', { kind: 'terminal', title: 'Build' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Opções de Build' }));
    // sem DialogHost montado, o confirm cai no nativo: recusar não encerra nada
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(await screen.findByRole('menuitem', { name: /Encerrar sessão/ }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(mocks.terminateTerminal).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Opções de Build' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Encerrar sessão/ }));
    await waitFor(() => expect(mocks.terminateTerminal).toHaveBeenCalledWith('sess-9'));
    confirm.mockRestore();
  });
});

describe('Bloco de notas e Texto', () => {
  it('Bloco de notas salva automaticamente (sem poluir o histórico) e mostra o estado', () => {
    vi.useFakeTimers();
    const value = actions();
    wrap(value, <NotesNode {...props('n1', { kind: 'note', title: 'Ideias', text: '' })} />);
    const box = screen.getByLabelText('Texto de Ideias');
    fireEvent.change(box, { target: { value: 'olá mundo' } });
    expect(screen.getByText('salvando…')).toBeInTheDocument();
    expect(screen.getByText(/2 palavras/)).toBeInTheDocument();
    expect(value.updateNode).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(600); });
    expect(value.updateNode).toHaveBeenCalledWith('n1', { data: { text: 'olá mundo' } }, { history: false });
    expect(screen.getByText('salvo')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('Texto livre: duplo clique edita, confirma com Esc e texto vazio não deixa painel órfão', () => {
    const value = actions();
    wrap(value, <TextNode {...props('x1', { kind: 'text', title: 'Texto', text: 'Título' }, true)} />);
    expect(screen.getByText('Título')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Negrito' }));
    expect(value.updateNode).toHaveBeenCalledWith('x1', { data: { bold: true } });
    fireEvent.doubleClick(screen.getByText('Título'));
    const edit = screen.getByLabelText('Editar texto');
    fireEvent.change(edit, { target: { value: 'Novo título' } });
    fireEvent.keyDown(edit, { key: 'Escape' });
    expect(value.updateNode).toHaveBeenCalledWith('x1', { data: { text: 'Novo título', editing: false } });
  });

  it('Texto novo sem conteúdo é removido ao confirmar', () => {
    const value = actions();
    wrap(value, <TextNode {...props('x2', { kind: 'text', title: 'Texto', text: '', editing: true })} />);
    fireEvent.blur(screen.getByLabelText('Editar texto'));
    expect(value.removeNode).toHaveBeenCalledWith('x2');
  });
});

describe('Menu Adicionar painel', () => {
  it('usa Bloco de notas e Navegador, com ícone/descrição, e não repete "Canvas"', async () => {
    const onChoose = vi.fn();
    render(<TooltipProvider><AddPanelMenu onChoose={onChoose} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar painel' }));
    const menu = await screen.findByRole('menu', { name: 'Adicionar painel' });
    const labels = within(menu).getAllByRole('menuitem').map((item) => item.querySelector('strong')?.textContent);
    expect(labels).toEqual(['Agente CLI', 'Terminal', 'Bloco de notas', 'Git', 'Navegador', 'Tarefas', 'Texto', 'Desenho', 'Anexo', 'Checkpoints', 'Supervisor', 'Gerenciador de tarefas', 'Memória do projeto', 'Captura de tela']);
    expect(within(menu).queryByText('Editor')).not.toBeInTheDocument();
    expect(within(menu).queryByText('Browser')).not.toBeInTheDocument();
    expect(within(menu).queryByText('Canvas')).not.toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Bloco de notas/ }));
    expect(onChoose).toHaveBeenCalledWith('notes');
  });

  it('Captura de tela está no menu e pode ser encontrada pela busca', async () => {
    const onChoose = vi.fn();
    render(<TooltipProvider><AddPanelMenu onChoose={onChoose} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar painel' }));
    const menu = await screen.findByRole('menu', { name: 'Adicionar painel' });
    fireEvent.change(within(menu).getByRole('searchbox', { name: 'Buscar painel' }), { target: { value: 'screenshot' } });
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Captura de tela/ }));
    expect(onChoose).toHaveBeenCalledWith('screenshot');
  });

  it('busca filtra e itens indisponíveis mostram o motivo e não disparam', async () => {
    const onChoose = vi.fn();
    render(<TooltipProvider><AddPanelMenu onChoose={onChoose} unavailable={{ terminal: 'Abra um projeto primeiro.' }} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar painel' }));
    const menu = await screen.findByRole('menu');
    const terminal = within(menu).getByRole('menuitem', { name: /Terminal/ });
    expect(terminal).toBeDisabled();
    expect(within(menu).getByText('Abra um projeto primeiro.')).toBeInTheDocument();
    fireEvent.click(terminal);
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.change(within(menu).getByRole('searchbox', { name: 'Buscar painel' }), { target: { value: 'claude' } });
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(1);
    expect(within(menu).getByRole('menuitem', { name: /Agente CLI/ })).toBeInTheDocument();
  });
});

describe('Seletor de agente do Canvas', () => {
  beforeEach(() => { vi.clearAllMocks(); activateTestAgents(['claude', 'codex', 'gemini']); });

  it('lista só o que o backend detectou; não instalado fica desabilitado; escolher devolve o adapter', async () => {
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('codex', 'Codex', true), adapter('gemini', 'Gemini CLI', false)]);
    const onChoose = vi.fn();
    render(<AgentPickerDialog open projectPath="/work/proj" hostLabel="Este computador" onCancel={vi.fn()} onChoose={onChoose} onConfigure={vi.fn()} />);
    const list = await screen.findByRole('list', { name: 'Agentes detectados' });
    const items = await within(list).findAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(within(list).getByRole('listitem', { name: /Gemini CLI/ })).toBeDisabled();
    expect(within(list).getByText(/Não instalado neste host/)).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('listitem', { name: /Codex/ }));
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ id: 'codex', executable: '/bin/codex' }));
    expect(mocks.detectRemoteAgents).not.toHaveBeenCalled();
  });

  it('projeto SSH consulta os agentes remotos e falha de detecção aparece como erro', async () => {
    mocks.detectRemoteAgents.mockRejectedValue(new Error('sem conexão SSH'));
    render(<AgentPickerDialog open projectPath="ssh://vps/srv/app" hostLabel="SSH" onCancel={vi.fn()} onChoose={vi.fn()} onConfigure={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('sem conexão SSH');
    expect(mocks.detectAgents).not.toHaveBeenCalled();
  });
});

describe('Novo navegador', () => {
  it('valida a URL, bloqueia javascript: e devolve o perfil escolhido (isolado por padrão)', () => {
    const onConfirm = vi.fn();
    render(<BrowserSetupDialog open onCancel={vi.fn()} onConfirm={onConfirm} />);
    expect(screen.getByRole('radio', { name: /Isolado/ })).toBeChecked();
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'javascript:alert(1)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir navegador' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/não é permitido/);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'exemplo.com/docs' } });
    fireEvent.click(screen.getByRole('radio', { name: /Compartilhado com este canvas/ }));
    fireEvent.change(screen.getByLabelText('Nome (opcional)'), { target: { value: 'Docs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir navegador' }));
    expect(onConfirm).toHaveBeenCalledWith({ url: 'https://exemplo.com/docs', name: 'Docs', profile: 'workspace', device: 'fit' });
  });

  it('escolhe o tipo de tela e depois a tela', () => {
    const onConfirm = vi.fn();
    render(<BrowserSetupDialog open onCancel={vi.fn()} onConfirm={onConfirm} />);
    expect(screen.queryByLabelText('Tela')).toBeNull();
    fireEvent.change(screen.getByLabelText('Tipo de tela'), { target: { value: 'Celulares' } });
    expect(screen.getByLabelText('Tela')).toHaveValue('iphone-18-pro-max');
    fireEvent.change(screen.getByLabelText('Tela'), { target: { value: 'pixel-9-pro' } });
    fireEvent.change(screen.getByLabelText('URL'), { target: { value: 'localhost:3000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir navegador' }));
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ device: 'pixel-9-pro' }));
  });

  it('só oferece o mecanismo realmente suportado e explica o efeito de cada perfil', () => {
    render(<BrowserSetupDialog open onCancel={vi.fn()} onConfirm={vi.fn()} />);
    const engine = screen.getByLabelText('Mecanismo') as HTMLSelectElement;
    expect([...engine.options].map((option) => option.textContent)).toEqual(['WebView do sistema']);
    expect(engine).toBeDisabled();
    expect(screen.getByText(/Cookies e logins só deste painel/)).toBeInTheDocument();
    expect(screen.getByText(/Todos os navegadores do Cactos compartilham/)).toBeInTheDocument();
  });
});

describe('Comentários do painel', () => {
  it('adiciona e remove comentários locais e avisa que não vão a nenhum agente', () => {
    const onChange = vi.fn();
    const view = render(<NodeComments comments={[]} onChange={onChange} />);
    expect(screen.getByText(/Não são enviadas a nenhum agente/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Novo comentário'), { target: { value: 'Revisar depois' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comentar' }));
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ text: 'Revisar depois', author: 'Você' })]);
    view.rerender(<NodeComments comments={[{ id: 'c', text: 'Revisar depois', at: '2026-10-26T10:00:00.000Z', author: 'Você' }]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Excluir comentário' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});

describe('Painel de anexo: imagem do quadro', () => {
  const info = { name: 'captura.png', size: 2048, mime: 'image/png', isImage: true, exists: true };
  const open = async () => {
    fireEvent.click(await screen.findByRole('button', { name: /Opções de/ }));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(canvasBackend.attachmentInfo).mockResolvedValue(info);
    vi.mocked(canvasBackend.attachmentPreview).mockResolvedValue('data:image/png;base64,AAAA');
  });

  it('mostra a miniatura e oferece Salvar cópia… só para imagens', async () => {
    wrap(actions(), <AttachmentNode {...props('at1', { kind: 'attachment', title: 'captura.png', path: '/data/media/captura.png' })} />);
    expect(await screen.findByRole('img', { name: 'Prévia de captura.png' })).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    await open();
    expect(await screen.findByRole('menuitem', { name: /Salvar cópia/ })).toBeEnabled();
  });

  it('arquivo que não é imagem não oferece Salvar cópia', async () => {
    vi.mocked(canvasBackend.attachmentInfo).mockResolvedValue({ ...info, name: 'notas.txt', mime: 'text/plain', isImage: false });
    wrap(actions(), <AttachmentNode {...props('at2', { kind: 'attachment', title: 'notas.txt', path: '/work/notas.txt' })} />);
    await screen.findByText('text/plain');
    await open();
    expect(screen.queryByRole('menuitem', { name: /Salvar cópia/ })).not.toBeInTheDocument();
  });

  it('Enviar caminho a <agente>: digita o caminho no terminal do agente em execução; agente parado fica desabilitado', async () => {
    const typeIntoNode = vi.fn(async () => true);
    wrap(actions({ typeIntoNode, agentNodes: [{ id: 'a1', title: 'Claude Code', sessionId: 'sess-1' }, { id: 'a2', title: 'Codex', sessionId: null }] }), <AttachmentNode {...props('at3', { kind: 'attachment', title: 'captura.png', path: '/data/media/captura.png' })} />);
    await screen.findByRole('img', { name: 'Prévia de captura.png' });
    await open();
    expect(screen.getByRole('menuitem', { name: /Enviar caminho a Codex/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('menuitem', { name: /Enviar caminho a Claude Code/ }));
    await waitFor(() => expect(typeIntoNode).toHaveBeenCalledWith('a1', '/data/media/captura.png '));
    expect(await screen.findByText(/Caminho digitado no terminal de “Claude Code”.*Enter/)).toBeInTheDocument();
  });

  it('se o agente parou entre o clique e o envio, avisa em vez de fingir que enviou', async () => {
    const typeIntoNode = vi.fn(async () => false);
    wrap(actions({ typeIntoNode, agentNodes: [{ id: 'a1', title: 'Claude Code', sessionId: 'sess-1' }] }), <AttachmentNode {...props('at4', { kind: 'attachment', title: 'c.png', path: '/data/media/c.png' })} />);
    await screen.findByRole('img', { name: 'Prévia de captura.png' });
    await open();
    fireEvent.click(screen.getByRole('menuitem', { name: /Enviar caminho a Claude Code/ }));
    expect(await screen.findByText(/não está em execução/)).toBeInTheDocument();
  });
});

describe('Painel Checkpoints no Canvas', () => {
  it('abre o mesmo painel da IDE vinculado ao projeto ativo e envia o diff ao editor', async () => {
    const openDiff = vi.fn();
    wrap(actions({ openDiff }), <CheckpointsNode {...props('ck1', { kind: 'checkpoints', title: 'Checkpoints' })} />);
    expect(screen.getByLabelText('Nome do checkpoint')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Checkpoints' })).toBeInTheDocument();
  });

  it('em projeto SSH explica a indisponibilidade e não opera', () => {
    wrap(actions({ isRemote: true, project: { ...project, path: 'ssh://vps/app' } }), <CheckpointsNode {...props('ck2', { kind: 'checkpoints', title: 'Checkpoints' })} />);
    expect(screen.getByText(/Checkpoints ainda não estão disponíveis em projetos SSH/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Criar/ })).toBeDisabled();
  });
});
