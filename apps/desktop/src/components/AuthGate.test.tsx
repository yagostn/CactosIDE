import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthGate } from './AuthGate';

const { currentCactosUser, loginCactos, cactosSessionPersistenceWarning } = vi.hoisted(() => ({
  currentCactosUser: vi.fn(),
  loginCactos: vi.fn(),
  cactosSessionPersistenceWarning: vi.fn((): string | null => null),
}));

vi.mock('../lib/auth-client', () => ({
  cactosApiUrl: 'https://api.example.test',
  cactosAuthConfigured: true,
  cactosAuthRequired: true,
  cactosSessionPersistenceWarning,
  currentCactosUser,
  heartbeatCactos: () => Promise.resolve(),
  loginCactos,
  logoutCactos: vi.fn(),
  registerCactos: vi.fn(),
  requestPasswordResetCactos: vi.fn(),
  resendVerificationCactos: vi.fn(),
  startDesktopOAuth: vi.fn(),
}));

describe('AuthGate', () => {
  beforeEach(() => vi.clearAllMocks());

  it('oferece cadastro com Google e GitHub e permite voltar ao login', async () => {
    currentCactosUser.mockResolvedValue(null);

    render(<AuthGate><span>IDE autenticada</span></AuthGate>);
    fireEvent.click(await screen.findByRole('button', { name: 'Criar conta Cactos' }));

    expect(screen.queryByText(/A mesma identidade protege/)).not.toBeInTheDocument();
    expect(screen.queryByText(/API: https:/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Criar conta com Google' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Criar conta com GitHub' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar para login' }));
    expect(screen.getByRole('heading', { name: 'Entre para usar a IDE' })).toBeInTheDocument();
  });

  it('permite tentar novamente quando a API está temporariamente indisponível', async () => {
    currentCactosUser
      .mockRejectedValueOnce(new Error('API temporariamente indisponível'))
      .mockResolvedValueOnce({ id: 'user-1', name: 'Yago', email: 'yago@example.test', role: 'user', emailVerified: true });

    render(<AuthGate><span>IDE autenticada</span></AuthGate>);

    expect(await screen.findByText('API temporariamente indisponível')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await waitFor(() => expect(screen.getByText('IDE autenticada')).toBeInTheDocument());
    expect(currentCactosUser).toHaveBeenCalledTimes(2);
  });

  it('informa quando a sessão desktop não pôde ser guardada no cofre do sistema', async () => {
    currentCactosUser.mockResolvedValue(null);
    loginCactos.mockResolvedValue({
      id: 'user-2',
      name: 'Conta QA',
      email: 'qa@example.test',
      role: 'user',
      emailVerified: true,
    });
    cactosSessionPersistenceWarning.mockReturnValue(
      'Cofre seguro indisponível: esta sessão ficará apenas na memória e será encerrada ao fechar a IDE.',
    );

    render(<AuthGate><span>IDE autenticada</span></AuthGate>);
    await screen.findByRole('textbox', { name: 'E-mail' });
    fireEvent.change(screen.getByRole('textbox', { name: 'E-mail' }), {
      target: { value: 'qa@example.test' },
    });
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'senha-segura' } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Sessão temporária');
    expect(screen.queryByText('Conta QA')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sair' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute(
      'title',
      expect.stringContaining('encerrada ao fechar a IDE'),
    );
  });
});
