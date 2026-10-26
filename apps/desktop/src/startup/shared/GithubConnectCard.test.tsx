import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogHost } from '../../components/shared/dialogs';
import { GithubConnectCard } from './GithubConnectCard';

const mocks = vi.hoisted(() => ({
  listTaskHubProviders: vi.fn(),
  listTaskHubConnections: vi.fn(),
  connectTaskHubProvider: vi.fn(),
  getTaskHubFlow: vi.fn(),
  cancelTaskHubFlow: vi.fn(),
  disconnectTaskHubConnection: vi.fn(),
  openAppLink: vi.fn(),
}));
vi.mock('../../lib/taskhub-client', () => mocks);
vi.mock('../../lib/app-links', () => ({ openAppLink: mocks.openAppLink }));
vi.mock('../../components/projects/OwnerAvatar', () => ({ OwnerAvatar: ({ owner }: { owner: string }) => <img alt={`avatar ${owner}`} /> }));

const connected = { id: 'c1', provider: 'github', label: 'octo-test', accountName: 'Octo Cat', status: 'connected', error: null };
const flowOf = (status: string) => ({ flowId: 'f1', provider: 'github', status, error: null, expiresAt: '' });
const setup = () => render(<><DialogHost /><GithubConnectCard session /></>);
const advance = (ms = 2100) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('GithubConnectCard', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.listTaskHubProviders.mockResolvedValue([{ provider: 'github', configured: true, label: 'GitHub' }]);
    mocks.listTaskHubConnections.mockResolvedValue([]);
    mocks.connectTaskHubProvider.mockResolvedValue({ flowId: 'f1', provider: 'github', status: 'pending', error: null, expiresAt: '' });
    mocks.cancelTaskHubFlow.mockResolvedValue(flowOf('cancelled'));
    mocks.disconnectTaskHubConnection.mockResolvedValue(undefined);
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => vi.useRealTimers());

  it('sem sessão Cactos explica que precisa entrar e não oferece conectar', () => {
    render(<GithubConnectCard session={false} />);
    expect(screen.getByText(/Entre na conta Cactos/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Conectar GitHub/ })).not.toBeInTheDocument();
    expect(mocks.listTaskHubConnections).not.toHaveBeenCalled();
  });

  it('credenciais ausentes no servidor: mensagem de configuração e nenhuma conexão simulada', async () => {
    mocks.listTaskHubProviders.mockResolvedValue([{ provider: 'github', configured: false, label: 'GitHub' }]);
    setup();
    expect(await screen.findByText(/ainda não configurada neste ambiente/)).toBeInTheDocument();
    expect(screen.queryByText(/Conectado/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Conectar GitHub/ })).not.toBeInTheDocument();
  });

  it('erro 503 ao iniciar também vira "não configurada", sem marcar conectado', async () => {
    mocks.connectTaskHubProvider.mockRejectedValue(new Error('OAuth GitHub Issues / Projects ainda não está configurado neste ambiente.'));
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Conectar GitHub/ }));
    expect(await screen.findByText(/ainda não configurada neste ambiente/)).toBeInTheDocument();
  });

  it('Conectando → Conectado só depois que o backend confirma; mostra avatar, nome e usuário', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Conectar GitHub/ }));
    await waitFor(() => expect(mocks.connectTaskHubProvider).toHaveBeenCalledWith('github'));
    expect(await screen.findByText(/Conectando/)).toBeInTheDocument();
    mocks.getTaskHubFlow.mockResolvedValueOnce(flowOf('pending'));
    await advance();
    expect(screen.queryByText(/Conectado ·/)).not.toBeInTheDocument();
    mocks.getTaskHubFlow.mockResolvedValueOnce(flowOf('connected'));
    mocks.listTaskHubConnections.mockResolvedValue([connected]);
    await advance();
    expect(await screen.findByText('Octo Cat')).toBeInTheDocument();
    expect(screen.getByText(/Conectado · @octo-test/)).toBeInTheDocument();
    expect(screen.getByAltText('avatar octo-test')).toBeInTheDocument();
  });

  it.each([
    ['cancelled', /recusou a autorização/],
    ['expired', /expirou/],
    ['failed', /não confirmou/],
  ])('estado %s mostra o motivo e permite tentar novamente', async (status, message) => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Conectar GitHub/ }));
    await waitFor(() => expect(mocks.connectTaskHubProvider).toHaveBeenCalled());
    mocks.getTaskHubFlow.mockResolvedValue(flowOf(status));
    await advance();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
  });

  it('cancelar interrompe o polling e avisa o backend', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Conectar GitHub/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(mocks.cancelTaskHubFlow).toHaveBeenCalledWith('f1'));
    await advance(6000);
    expect(mocks.getTaskHubFlow).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: /Conectar GitHub/ })).toBeInTheDocument();
  });

  it('conectado: Gerenciar conta e Trocar conta (reabre a autorização)', async () => {
    mocks.listTaskHubConnections.mockResolvedValue([connected]);
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Gerenciar conta/ }));
    expect(mocks.openAppLink).toHaveBeenCalledWith('https://github.com/settings/applications');
    fireEvent.click(screen.getByRole('button', { name: 'Trocar conta' }));
    await waitFor(() => expect(mocks.connectTaskHubProvider).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Conectando/)).toBeInTheDocument();
  });

  it('desconectar pede confirmação, remove a conexão e volta a "Conectar GitHub"; cancelar a confirmação não remove', async () => {
    mocks.listTaskHubConnections.mockResolvedValue([connected]);
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Desconectar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(mocks.disconnectTaskHubConnection).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Desconectar' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((button) => button.textContent === 'Desconectar')!);
    await waitFor(() => expect(mocks.disconnectTaskHubConnection).toHaveBeenCalledWith('c1'));
    expect(await screen.findByRole('button', { name: /Conectar GitHub/ })).toBeInTheDocument();
  });

  it('token revogado/expirado aparece como reconectar, nunca como conectado', async () => {
    mocks.listTaskHubConnections.mockResolvedValue([{ ...connected, status: 'error', error: 'revogado' }]);
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent(/expirou ou foi revogada/);
    expect(screen.queryByText(/Conectado ·/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reconectar' })).toBeInTheDocument();
  });
});
