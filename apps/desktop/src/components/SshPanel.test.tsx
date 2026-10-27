import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SshPanel } from './SshPanel';

const mocks = vi.hoisted(() => ({
  listSshConnections: vi.fn(),
  listSshConfigHosts: vi.fn(),
  saveSshConnection: vi.fn(),
  testSshConnection: vi.fn(),
}));
vi.mock('../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/runtime')>()), ...mocks }));

const connection = { id: 'qa-host', name: 'QA VPS', host: 'qa.example.test', port: 22, username: 'deploy', identityFile: null, forwardAgent: 0, createdAt: '', updatedAt: '' };

describe('SshPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listSshConnections.mockResolvedValue([connection]);
    mocks.listSshConfigHosts.mockResolvedValue([]);
    mocks.testSshConnection.mockResolvedValue('Conexão SSH validada para deploy@qa.example.test:22');
    mocks.saveSshConnection.mockResolvedValue(connection);
  });

  it('testa um host salvo e abre seu terminal somente quando solicitado', async () => {
    const onOpenTerminal = vi.fn();
    render(<SshPanel onOpenTerminal={onOpenTerminal} />);
    expect(await screen.findByText('Não testado')).toBeInTheDocument();
    expect(mocks.testSshConnection).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Testar QA VPS' }));
    await waitFor(() => expect(screen.getByText('Teste aprovado')).toBeInTheDocument());
    expect(mocks.testSshConnection).toHaveBeenCalledWith('qa-host');
    fireEvent.click(screen.getByRole('button', { name: 'Abrir terminal de QA VPS' }));
    expect(onOpenTerminal).toHaveBeenCalledWith('qa-host');
  });

  it('salva um novo host sem iniciar conexão automaticamente', async () => {
    mocks.listSshConnections.mockResolvedValueOnce([]).mockResolvedValue([connection]);
    render(<SshPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar host' }));
    fireEvent.change(screen.getByLabelText('Rótulo'), { target: { value: 'QA VPS' } });
    fireEvent.change(screen.getByLabelText('Host ou alias *'), { target: { value: 'qa.example.test' } });
    fireEvent.change(screen.getByLabelText('Nome de usuário'), { target: { value: 'deploy' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Adicionar host' }));
    await waitFor(() => expect(mocks.saveSshConnection).toHaveBeenCalledWith(expect.objectContaining({ host: 'qa.example.test', username: 'deploy', port: 22, forwardAgent: false })));
    expect(mocks.testSshConnection).not.toHaveBeenCalled();
  });

  it('mostra aliases do ssh/config para revisão antes de salvar', async () => {
    mocks.listSshConnections.mockResolvedValue([]);
    mocks.listSshConfigHosts.mockResolvedValue([{ alias: 'qa-alias', host: 'qa.example.test', username: 'deploy', port: 2222 }]);
    render(<SshPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Importar de/ }));
    fireEvent.click(await screen.findByRole('button', { name: /qa-alias/ }));
    expect(screen.getByLabelText('Host ou alias *')).toHaveValue('qa-alias');
    expect(screen.getByLabelText('Nome de usuário')).toHaveValue('deploy');
    expect(screen.getByLabelText('Porta')).toHaveValue(2222);
    expect(mocks.saveSshConnection).not.toHaveBeenCalled();
  });
});
