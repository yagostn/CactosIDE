import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CactosAuthContext } from '../components/AuthGate';
import type { CactosUser } from '../lib/auth-client';
import { OnboardingGate } from './OnboardingGate';
import { SetupGate } from './SetupGate';
import { defaultStartupState } from './startup-state';
import { useStartupStore } from './startup-store';

vi.mock('../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/runtime')>()), isTauriRuntime: true }));
vi.mock('./onboarding/FirstRunFlow', () => ({ FirstRunFlow: ({ onFinished, onDismiss }: { onFinished: () => void; onDismiss?: () => void }) => <div>configuração<button onClick={onFinished}>fim</button>{onDismiss && <button onClick={onDismiss}>fechar</button>}</div> }));

const user = { id: 'u', name: 'QA', email: 'qa@test.invalid' } as CactosUser;

/** Faz o papel do `AuthGate`: sem sessão mostra o login; com sessão fornece o usuário e libera os filhos. */
function AuthStub({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<CactosUser | null>(null);
  if (!session) return <button onClick={() => setSession(user)}>login</button>;
  return <CactosAuthContext.Provider value={session}>{children}</CactosAuthContext.Provider>;
}
const App = () => (
  <OnboardingGate><AuthStub><SetupGate><p>app</p></SetupGate></AuthStub></OnboardingGate>
);
const done = () => {
  const state = defaultStartupState();
  state.onboarding.completedAt = '2026-10-26T10:00:00.000Z';
  useStartupStore.setState({ ...state, reviewing: false });
};

describe('ordem: apresentação → login → configuração → app', () => {
  beforeEach(() => useStartupStore.setState({ ...defaultStartupState(), reviewing: false }));

  it('primeira execução: apresentação, depois login, depois configuração; o app só no fim', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: /Um novo jeito de desenvolver\./ })).toBeInTheDocument();
    expect(screen.queryByText('login')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Começar/ }));
    expect(screen.getByText('login')).toBeInTheDocument();
    expect(screen.queryByText('configuração')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('login'));
    expect(screen.getByText('configuração')).toBeInTheDocument();
    expect(screen.queryByText('app')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('fim'));
    // `completeOnboarding` exige o aceite quando há documentos publicados; aqui o mock chama só `onFinished`.
    act(() => useStartupStore.setState({ onboarding: { ...useStartupStore.getState().onboarding, completedAt: '2026-10-26T10:00:00.000Z' } }));
    expect(screen.getByText('app')).toBeInTheDocument();
  });

  it('"Pular apresentação" não dispensa o login nem a configuração', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Pular apresentação' }));
    expect(screen.queryByRole('heading', { name: /Um novo jeito/ })).not.toBeInTheDocument();
    expect(screen.getByText('login')).toBeInTheDocument();
    expect(useStartupStore.getState().onboarding.completedAt).toBeNull();
    fireEvent.click(screen.getByText('login'));
    expect(screen.getByText('configuração')).toBeInTheDocument();
  });

  it('a apresentação não reaparece depois de vista, mesmo sem concluir a configuração', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Começar/ }));
    expect(useStartupStore.getState().onboarding.presentedAt).not.toBeNull();
  });

  it('configuração concluída não reaparece (reabertura) e o login continua sendo exigido sem sessão', () => {
    done();
    render(<App />);
    expect(screen.queryByRole('heading', { name: /Um novo jeito/ })).not.toBeInTheDocument();
    expect(screen.getByText('login')).toBeInTheDocument();
    fireEvent.click(screen.getByText('login'));
    expect(screen.getByText('app')).toBeInTheDocument();
    expect(screen.queryByText('configuração')).not.toBeInTheDocument();
  });

  it('rever a configuração nas Configurações reabre o fluxo e dispensar volta ao app sem refazer', () => {
    done();
    render(<CactosAuthContext.Provider value={user}><SetupGate><p>app</p></SetupGate></CactosAuthContext.Provider>);
    expect(screen.getByText('app')).toBeInTheDocument();
    act(() => useStartupStore.getState().startReview());
    expect(screen.getByText('configuração')).toBeInTheDocument();
    fireEvent.click(screen.getByText('fechar'));
    expect(screen.getByText('app')).toBeInTheDocument();
    expect(useStartupStore.getState().onboarding.completedAt).toBe('2026-10-26T10:00:00.000Z');
  });

  it('"Personalizar" nas Configurações reabre a configuração em Aparência e editor', () => {
    done();
    render(<CactosAuthContext.Provider value={user}><SetupGate><p>app</p></SetupGate></CactosAuthContext.Provider>);
    act(() => useStartupStore.getState().reopenPersonalization());
    expect(screen.getByText('configuração')).toBeInTheDocument();
    expect(useStartupStore.getState().onboarding.step).toBe(1);
  });
});
