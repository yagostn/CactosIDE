import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SshConnection } from '@cactos-ide/shared-types';
import type { BackupInfo, ClientScan, McpServer, McpTestResult } from '../../lib/mcp-hub';
import { emptyServer } from '../../lib/mcp-hub';
import { DialogHost } from '../shared/dialogs';
import { TooltipProvider } from '../shared/Tooltip';
import { McpHub } from './McpHub';

const mocks = vi.hoisted(() => ({
  support: vi.fn(), preview: vi.fn(), list: vi.fn(), save: vi.fn(), remove: vi.fn(), test: vi.fn(), scan: vi.fn(), import: vi.fn(), syncPreview: vi.fn(), syncApply: vi.fn(), backups: vi.fn(), restore: vi.fn(), openLink: vi.fn(),
}));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true }));
vi.mock('../../lib/app-links', () => ({ openAppLink: mocks.openLink, LEGAL_LINKS: {} }));
vi.mock('../../lib/mcp-hub', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/mcp-hub')>()),
  mcpHubAgentSupport: mocks.support, mcpHubSessionPreview: mocks.preview, mcpHubList: mocks.list, mcpHubSave: mocks.save, mcpHubDelete: mocks.remove, mcpHubTest: mocks.test, mcpHubScanClients: mocks.scan, mcpHubImport: mocks.import,
  mcpHubSyncPreview: mocks.syncPreview, mcpHubSyncApply: mocks.syncApply, mcpHubBackups: mocks.backups, mcpHubRestore: mocks.restore,
}));

const ssh: SshConnection[] = [{ id: 'vps', name: 'Minha VPS', host: 'h', port: 22, username: 'u', identityFile: null, forwardAgent: 0, createdAt: '', updatedAt: '' }];
const server = (partial: Partial<McpServer>): McpServer => emptyServer({ id: 'mcp-1', name: 'fs', command: 'npx', args: ['-y', 'fs-mcp'], agents: ['claude'], ...partial });
const okResult: McpTestResult = { at: '2026-10-27T10:00:00Z', ok: true, message: 'Handshake concluído: 2 ferramenta(s).', serverName: 'fs-server', serverVersion: '1.2', protocolVersion: '2025-06-18', tools: [{ name: 'read_file', description: 'Lê um arquivo' }, { name: 'list_dir', description: null }], resources: 1, prompts: null, log: ['iniciando token=••••'] };

const setup = () => render(<TooltipProvider><DialogHost /><McpHub sshConnections={ssh} projectPath="/work/app" /></TooltipProvider>);
const mine = () => within(screen.getByRole('list', { name: 'Meus MCPs' }));

describe('MCP Hub', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => typeof mock === 'function' && mock.mockReset());
    mocks.list.mockResolvedValue([]);
    mocks.backups.mockResolvedValue([]);
    mocks.support.mockResolvedValue([{ agentId: 'claude', supported: true, how: '--mcp-config com arquivo temporário (0600)' }, { agentId: 'codex', supported: true, how: 'overrides -c mcp_servers.*' }]);
    mocks.save.mockImplementation(async (value: McpServer) => ({ ...value, id: value.id || 'mcp-new' }));
  });

  it('mostra o estado vazio, o catálogo sugerido e explica que MCP não é login de agente', async () => {
    setup();
    expect(await screen.findByText(/Nenhum servidor ainda/)).toBeInTheDocument();
    expect(screen.getByText(/O MCP é separado do login do agente/)).toBeInTheDocument();
    const catalog = within(screen.getByRole('list', { name: 'Catálogo de MCPs' }));
    for (const name of ['github', 'supabase', 'figma', 'playwright', 'context7']) expect(catalog.getByText(name, { selector: 'strong' })).toBeInTheDocument();
  });

  it('lista servidores com transporte, ambiente, origem, segredos e resultado do último teste', async () => {
    mocks.list.mockResolvedValue([
      server({ lastTest: okResult, secretKeys: ['API_KEY'], origin: 'import:claude' }),
      server({ id: 'mcp-2', name: 'remoto', transport: 'http', url: 'https://mcp.exemplo.com/mcp', command: null, args: [], environment: 'ssh:vps', origin: 'catalog:github' }),
    ]);
    setup();
    const rows = await waitFor(() => mine().getAllByRole('listitem'));
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Teste OK · 2 ferramentas')).toBeInTheDocument();
    expect(within(rows[0]).getByText(/1 segredo\(s\) no cofre/)).toBeInTheDocument();
    expect(within(rows[0]).getByText(/Importado do Claude/)).toBeInTheDocument();
    expect(within(rows[1]).getByText('SSH · Minha VPS')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Nunca testado')).toBeInTheDocument();
    expect(within(rows[1]).getByText('https://mcp.exemplo.com/mcp')).toBeInTheDocument();
  });

  it('Testar roda o handshake e mostra ferramentas e log sanitizado', async () => {
    mocks.list.mockResolvedValueOnce([server({})]).mockResolvedValue([server({ lastTest: okResult })]);
    mocks.test.mockResolvedValue(okResult);
    setup();
    fireEvent.click(await mine().findByRole('button', { name: /Testar/ }));
    await waitFor(() => expect(mocks.test).toHaveBeenCalledWith('mcp-1'));
    const tools = await screen.findByRole('list', { name: 'Ferramentas de fs' });
    expect(within(tools).getByText('read_file')).toBeInTheDocument();
    expect(screen.getByText(/Servidor: fs-server 1.2 · protocolo 2025-06-18 · 1 recurso/)).toBeInTheDocument();
    expect(screen.getByText(/Log sanitizado/)).toBeInTheDocument();
  });

  it('falha de teste aparece como erro claro', async () => {
    const failed: McpTestResult = { ...okResult, ok: false, message: 'tempo esgotado aguardando initialize', tools: [], serverName: null, log: [] };
    mocks.list.mockResolvedValueOnce([server({})]).mockResolvedValue([server({ lastTest: failed })]);
    mocks.test.mockResolvedValue(failed);
    setup();
    fireEvent.click(await mine().findByRole('button', { name: /Testar/ }));
    expect(await screen.findByText(/tempo esgotado aguardando initialize/)).toBeInTheDocument();
    expect(screen.getAllByText('Teste falhou').length).toBeGreaterThan(0);
  });

  it('catálogo: GitHub pede o cabeçalho Authorization, guarda como segredo e registra a origem', async () => {
    setup();
    const catalog = within(await screen.findByRole('list', { name: 'Catálogo de MCPs' }));
    fireEvent.click(catalog.getByRole('button', { name: 'Adicionar github do catálogo' }));
    const form = await screen.findByRole('form', { name: 'Servidor MCP' });
    expect(within(form).getByLabelText('URL')).toHaveValue('https://api.githubcopilot.com/mcp/');
    expect(within(form).getByLabelText('Transporte')).toHaveValue('http');
    fireEvent.change(within(form).getByLabelText(/Valor de Authorization/), { target: { value: 'Bearer ghp_exemplo123' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Claude Code' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Adicionar servidor' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    const [saved, secrets] = mocks.save.mock.calls[0] as [McpServer, Record<string, string>];
    expect(secrets).toEqual({ Authorization: 'Bearer ghp_exemplo123' });
    expect(saved.headers).toEqual({});
    expect(saved).toMatchObject({ name: 'github', transport: 'http', secretKeys: ['Authorization'], origin: 'catalog:github', agents: ['claude'], environment: 'local', scope: 'global', command: null });
    expect(JSON.stringify(saved)).not.toContain('ghp_exemplo123');
  });

  it('catálogo diferencia conta, app local e serviços sem login, com defaults seguros', async () => {
    setup();
    const catalog = within(await screen.findByRole('list', { name: 'Catálogo de MCPs' }));
    expect(catalog.getAllByText('PAT obrigatório')).toHaveLength(2);
    expect(catalog.getByText('App local')).toBeInTheDocument();
    expect(catalog.getByText('Sem conta')).toBeInTheDocument();
    expect(catalog.getByText('Chave opcional')).toBeInTheDocument();

    fireEvent.click(catalog.getByRole('button', { name: 'Adicionar supabase do catálogo' }));
    let form = await screen.findByRole('form', { name: 'Servidor MCP' });
    expect(within(form).getByLabelText('URL')).toHaveValue('https://mcp.supabase.com/mcp?read_only=true');
    expect(within(form).getByLabelText(/Valor de Authorization/)).toHaveAttribute('placeholder', 'Bearer sbp_…');
    fireEvent.click(within(form).getByRole('button', { name: 'Cancelar' }));

    fireEvent.click(catalog.getByRole('button', { name: 'Adicionar playwright do catálogo' }));
    form = await screen.findByRole('form', { name: 'Servidor MCP' });
    expect(within(form).getByLabelText('Argumentos')).toHaveValue('-y\n@playwright/mcp@latest');
    fireEvent.click(within(form).getByRole('button', { name: 'Cancelar' }));

    fireEvent.click(catalog.getByRole('button', { name: 'Adicionar context7 do catálogo' }));
    form = await screen.findByRole('form', { name: 'Servidor MCP' });
    expect(within(form).getByLabelText(/Valor de CONTEXT7_API_KEY/)).toHaveAttribute('placeholder', 'ctx7… (opcional)');
    fireEvent.click(within(form).getByRole('button', { name: 'Adicionar servidor' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    const [saved, secrets] = mocks.save.mock.calls.at(-1) as [McpServer, Record<string, string>];
    expect(saved.secretKeys).toEqual([]);
    expect(secrets).toEqual({});
  });

  it('cadastro manual stdio: argumentos por linha, variáveis não secretas e validação imediata', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Adicionar servidor/ }));
    const form = await screen.findByRole('form', { name: 'Servidor MCP' });
    const submit = within(form).getByRole('button', { name: 'Adicionar servidor' });
    expect(submit).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Nome'), { target: { value: 'meu mcp' } });
    fireEvent.change(within(form).getByLabelText('Comando'), { target: { value: 'npx; rm -rf /' } });
    expect(await within(form).findByText(/Nome: 1–48 caracteres/)).toBeInTheDocument();
    expect(within(form).getByText(/caracteres de shell/)).toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Nome'), { target: { value: 'meu-mcp' } });
    fireEvent.change(within(form).getByLabelText('Comando'), { target: { value: 'npx' } });
    fireEvent.change(within(form).getByLabelText('Argumentos'), { target: { value: '-y\n@scope/pacote\n' } });
    fireEvent.click(within(form).getByRole('button', { name: /Adicionar variável/ }));
    fireEvent.change(within(form).getByLabelText('Variável 1'), { target: { value: 'MODO' } });
    fireEvent.change(within(form).getByLabelText(/Valor de MODO/), { target: { value: 'leitura' } });
    fireEvent.click(within(form).getByRole('checkbox', { name: /Secreto/ })); // vira não secreto
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    const [saved, secrets] = mocks.save.mock.calls[0] as [McpServer, Record<string, string>];
    expect(saved).toMatchObject({ name: 'meu-mcp', transport: 'stdio', command: 'npx', args: ['-y', '@scope/pacote'], env: { MODO: 'leitura' }, secretKeys: [], url: null });
    expect(secrets).toEqual({});
  });

  it('URL insegura (http remoto) é recusada no formulário', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Adicionar servidor/ }));
    const form = await screen.findByRole('form', { name: 'Servidor MCP' });
    fireEvent.change(within(form).getByLabelText('Transporte'), { target: { value: 'http' } });
    fireEvent.change(within(form).getByLabelText('Nome'), { target: { value: 'x' } });
    fireEvent.change(within(form).getByLabelText('URL'), { target: { value: 'http://servidor.exemplo.com/mcp' } });
    expect(await within(form).findByText(/https:\/\/ \(http:\/\/ só para localhost\)/)).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Adicionar servidor' })).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('URL'), { target: { value: 'http://localhost:3845/mcp' } });
    expect(within(form).getByRole('button', { name: 'Adicionar servidor' })).toBeEnabled();
  });

  it('editar mantém segredos já guardados (valor vazio = manter) e nunca mostra o valor', async () => {
    mocks.list.mockResolvedValue([server({ transport: 'stdio', secretKeys: ['API_KEY'], env: { MODO: 'x' } })]);
    setup();
    fireEvent.click(await mine().findByRole('button', { name: 'Editar fs' }));
    const form = await screen.findByRole('form', { name: 'Servidor MCP' });
    const secretValue = within(form).getByLabelText(/Valor de API_KEY/);
    expect(secretValue).toHaveValue('');
    expect(secretValue).toHaveAttribute('placeholder', expect.stringContaining('cofre'));
    fireEvent.click(within(form).getByRole('button', { name: 'Salvar alterações' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    const [saved, secrets] = mocks.save.mock.calls[0] as [McpServer, Record<string, string>];
    expect(saved.secretKeys).toEqual(['API_KEY']);
    expect(saved.env).toEqual({ MODO: 'x' });
    expect(secrets).toEqual({});
    expect(saved.id).toBe('mcp-1');
  });

  it('matriz de agentes e ativação salvam sem tocar nos segredos', async () => {
    mocks.list.mockResolvedValue([server({})]);
    setup();
    fireEvent.click(await mine().findByRole('button', { name: 'Detalhes de fs' }));
    const matrix = within(await screen.findByRole('group', { name: 'Agentes autorizados em fs' }));
    expect(matrix.getByRole('button', { name: /Claude Code/ })).toHaveAttribute('aria-pressed', 'true');
    expect(matrix.getByRole('button', { name: /Codex/ })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(matrix.getByRole('button', { name: /Codex/ }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save.mock.calls[0][0].agents).toEqual(['claude', 'codex']);
    expect(mocks.save.mock.calls[0][1]).toEqual({});
    expect(matrix.getByRole('button', { name: /Gemini CLI/ })).toHaveTextContent('manual');
    fireEvent.click(mine().getByRole('switch', { name: 'Desativar fs' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][0].enabled).toBe(false);
  });

  it('remover pede confirmação e apaga o cadastro', async () => {
    mocks.list.mockResolvedValue([server({})]);
    setup();
    fireEvent.click(await mine().findByRole('button', { name: 'Remover fs' }));
    expect(mocks.remove).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Remover' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('mcp-1'));
  });

  const scanResult = (): ClientScan[] => [
    { client: 'claude', path: '/home/u/.claude.json', found: true, error: null, entries: [
      { client: 'claude', name: 'github', transport: 'http', scope: 'global', projectPath: null, command: null, url: 'https://api.exemplo.com/mcp', envKeys: [], headerKeys: ['Authorization'], notes: [], alreadyInHub: false },
      { client: 'claude', name: 'legado', transport: 'sse', scope: 'global', projectPath: null, command: null, url: 'https://velho', envKeys: [], headerKeys: [], notes: ['Transporte SSE legado não é importado.'], alreadyInHub: false },
      { client: 'claude', name: 'repetido', transport: 'stdio', scope: 'global', projectPath: null, command: 'npx', url: null, envKeys: ['TOKEN'], headerKeys: [], notes: [], alreadyInHub: true },
    ] },
    { client: 'codex', path: '/home/u/.codex/config.toml', found: false, error: null, entries: [] },
  ];

  it('importação: lê sem alterar, mostra só nomes de segredos, bloqueia SSE/duplicados e importa a seleção', async () => {
    mocks.scan.mockResolvedValue(scanResult());
    mocks.import.mockResolvedValue({ imported: ['github'], skipped: [] });
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Ler configurações/ }));
    const claude = within(await screen.findByLabelText('Configuração do Claude Code'));
    expect(claude.getByText(/segredos: Authorization \(ocultos\)/)).toBeInTheDocument();
    expect(claude.getByRole('checkbox', { name: 'Importar legado (claude)' })).toBeDisabled();
    expect(claude.getByRole('checkbox', { name: 'Importar repetido (claude)' })).toBeDisabled();
    expect(claude.getByText('Já no Hub')).toBeInTheDocument();
    expect(claude.getByText(/SSE legado/)).toBeInTheDocument();
    expect(screen.getByText(/arquivo não encontrado/)).toBeInTheDocument();
    const pick = claude.getByRole('checkbox', { name: 'Importar github (claude)' });
    expect(pick).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: /Importar 1 selecionado/ }));
    await waitFor(() => expect(mocks.import).toHaveBeenCalledWith([{ client: 'claude', name: 'github', scope: 'global', projectPath: null }]));
    expect(await screen.findByText(/1 importado\(s\)/)).toBeInTheDocument();
  });

  it('sincronização: prévia com adicionados/atualizados/ignorados, aviso de segredos e confirmação explícita', async () => {
    mocks.list.mockResolvedValue([server({})]);
    mocks.syncPreview.mockResolvedValue({ client: 'claude', path: '/home/u/.claude.json', exists: true, add: ['fs'], update: ['github'], skipped: [{ name: 'remoto', reason: 'pertence a um host SSH; a sincronização remota não é suportada' }], writesSecrets: true });
    const backup: BackupInfo = { id: '20261027T100000-claude-abc123', client: 'claude', path: '/home/u/.claude.json', createdAt: '2026-10-27T10:00:00Z', existed: true };
    mocks.syncApply.mockResolvedValue({ preview: {}, backup });
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Sincronizar com Claude Code/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('fs')).toBeInTheDocument();
    expect(within(dialog).getByText(/Atualizar:/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Ignorado “remoto”.*SSH/)).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/valores secretos.*serão gravados/);
    expect(mocks.syncApply).not.toHaveBeenCalled();
    expect(mocks.syncPreview).toHaveBeenCalledWith('claude', ['mcp-1']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar e sincronizar' }));
    await waitFor(() => expect(mocks.syncApply).toHaveBeenCalledWith('claude', ['mcp-1']));
    expect(await within(dialog).findByText(/Backup criado/)).toBeInTheDocument();
    expect(within(dialog).getByText(backup.id)).toBeInTheDocument();
  });

  it('backups listados podem ser restaurados após confirmação', async () => {
    mocks.list.mockResolvedValue([server({})]);
    mocks.backups.mockResolvedValue([{ id: 'b1', client: 'codex', path: '/home/u/.codex/config.toml', createdAt: '2026-10-27T10:00:00Z', existed: false }]);
    mocks.restore.mockResolvedValue({});
    setup();
    const list = within(await screen.findByRole('list', { name: 'Backups das configurações' }));
    expect(list.getByText(/o arquivo não existia/)).toBeInTheDocument();
    fireEvent.click(list.getByRole('button', { name: /Restaurar backup/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(mocks.restore).toHaveBeenCalledWith('b1'));
  });

  it('erro do backend aparece sem quebrar a tela', async () => {
    mocks.list.mockRejectedValue(new Error('cofre indisponível'));
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent(/cofre indisponível/);
    expect(screen.getByText(/Nenhum servidor ainda/)).toBeInTheDocument();
  });

  it('mostra o logo de cada MCP (marcas licenciadas) e o ícone genérico para os demais', async () => {
    mocks.list.mockResolvedValue([server({ name: 'github-prod' }), server({ id: 'mcp-9', name: 'meu-servidor' })]);
    const { container } = setup();
    await mine().findAllByRole('listitem');
    const catalog = within(screen.getByRole('list', { name: 'Catálogo de MCPs' }));
    const src = (row: HTMLElement) => row.querySelector('img')?.getAttribute('src');
    const catalogRow = (name: string) => catalog.getByText(name, { selector: 'strong' }).closest('.ag-row') as HTMLElement;
    expect(src(catalogRow('github'))).toBe('/logos/mcp-github.svg');
    expect(src(catalogRow('supabase'))).toBe('/logos/mcp-supabase.svg');
    expect(src(catalogRow('figma'))).toBe('/logos/mcp-figma.svg');
    expect(src(catalogRow('playwright'))).toBe('/logos/mcp-generic.svg');
    expect(src(catalogRow('context7'))).toBe('/logos/mcp-generic.svg');
    const rows = mine().getAllByRole('listitem');
    expect(src(rows[0])).toBe('/logos/mcp-github.svg');
    expect(src(rows[1])).toBe('/logos/mcp-generic.svg');
    expect(container.querySelectorAll('img[alt=""]').length).toBeGreaterThanOrEqual(7);
  });

  it('a matriz marca como manual os agentes sem entrega por sessão e usa o suporte informado pelo backend', async () => {
    mocks.list.mockResolvedValue([server({})]);
    setup();
    fireEvent.click(await mine().findByRole('button', { name: 'Detalhes de fs' }));
    const matrix = within(await screen.findByRole('group', { name: 'Agentes autorizados em fs' }));
    expect(matrix.getByRole('button', { name: /Claude Code/ })).not.toHaveTextContent('manual');
    expect(matrix.getByRole('button', { name: /Codex/ })).not.toHaveTextContent('manual');
    expect(matrix.getByRole('button', { name: /Grok CLI/ })).toHaveTextContent('manual');
    expect(matrix.getByRole('button', { name: /Claude Code/ })).toHaveAttribute('title', expect.stringContaining('--mcp-config'));
  });

  it('pré-visualiza a entrega por agente: recebe, bloqueados com motivo e fora do escopo', async () => {
    mocks.list.mockResolvedValue([server({ agents: ['claude', 'grok'] })]);
    mocks.preview.mockImplementation(async (request: { agentId: string }) => request.agentId === 'claude'
      ? { agentId: 'claude', supported: true, how: 'x', injected: ['github'], skipped: [{ name: 'escreve', reason: 'sessão somente leitura: ative “Permitir em sessões somente leitura” neste MCP' }], outOfScope: [{ name: 'outro', reason: 'é de outro projeto' }] }
      : { agentId: request.agentId, supported: false, how: 'sem entrega', injected: [], skipped: [{ name: 'fs', reason: 'este agente não tem entrega por sessão; configure no próprio agente' }], outOfScope: [] });
    setup();
    const list = within(await screen.findByRole('list', { name: 'Entrega por agente' }));
    expect(list.getByText('Entrega por sessão')).toBeInTheDocument();
    expect(list.getByText('Manual')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Permissão da sessão'), { target: { value: 'read-only' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pré-visualizar entrega' }));
    await waitFor(() => expect(mocks.preview).toHaveBeenCalledTimes(2));
    expect(mocks.preview).toHaveBeenCalledWith({ agentId: 'claude', projectPath: '/work/app', sandbox: 'read-only', delivery: 'process' });
    expect(await list.findByText('github')).toBeInTheDocument();
    expect(list.getByText(/Bloqueado “escreve”.*somente leitura/)).toBeInTheDocument();
    expect(list.getByText(/Fora do escopo “outro”: é de outro projeto/)).toBeInTheDocument();
    expect(list.getByText(/não tem entrega por sessão/)).toBeInTheDocument();
  });

  it('o diálogo guarda "Permitir em sessões somente leitura" (padrão desligado)', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Adicionar servidor/ }));
    const form = await screen.findByRole('form', { name: 'Servidor MCP' });
    const toggle = within(form).getByRole('switch', { name: 'Permitir em sessões somente leitura' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.change(within(form).getByLabelText('Nome'), { target: { value: 'ro-ok' } });
    fireEvent.change(within(form).getByLabelText('Comando'), { target: { value: 'npx' } });
    fireEvent.click(toggle);
    fireEvent.click(within(form).getByRole('button', { name: 'Adicionar servidor' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect((mocks.save.mock.calls[0][0] as McpServer).allowReadOnly).toBe(true);
  });
});
