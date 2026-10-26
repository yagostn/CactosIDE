import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CactosAuthContext } from '../components/AuthGate';
import type { CactosUser } from '../lib/auth-client';
import { OnboardingGate } from './OnboardingGate';
import { PersonalizationGate } from './personalization/PersonalizationGate';
import { defaultStartupState } from './startup-state';
import { useStartupStore } from './startup-store';

vi.mock('../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/runtime')>()), isTauriRuntime: true }));
vi.mock('../lib/auth-client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/auth-client')>()), cactosAuthConfigured: true, cactosAuthRequired: true }));
vi.mock('./onboarding/FirstRunFlow', () => ({ FirstRunFlow: ({ onFinished, onDismiss }: { onFinished: () => void; onDismiss?: () => void }) => <div>assistente<button onClick={onFinished}>fim</button>{onDismiss && <button onClick={onDismiss}>fechar</button>}</div> }));
vi.mock('./personalization/PersonalizationWizard', () => ({ PersonalizationWizard: () => <div>personalização</div> }));

const user = { id: 'u', name: 'QA', email: 'qa@test.invalid' } as CactosUser;
const done = (personalization: 'pending' | 'completed' | 'skipped') => {
  const state = defaultStartupState();
  state.onboarding.completedAt = '2026-10-26T10:00:00.000Z';
  state.personalization.status = personalization;
  useStartupStore.setState({ ...state, reviewing: false });
};

describe('ordem: onboarding → login → personalização → workspace', () => {
  beforeEach(() => useStartupStore.setState({ ...defaultStartupState(), reviewing: false }));

  it('primeira execução mostra só a apresentação e depois o assistente, nunca o app', () => {
    render(<OnboardingGate><p>app</p></OnboardingGate>);
    expect(screen.queryByText('assistente')).not.toBeInTheDocument();
    expect(screen.queryByText('app')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Começar configuração/ }));
    expect(screen.getByText('assistente')).toBeInTheDocument();
    expect(screen.queryByText('app')).not.toBeInTheDocument();
  });

  it('onboarding concluído não reaparece (reabertura)', () => {
    done('completed');
    render(<OnboardingGate><p>app</p></OnboardingGate>);
    expect(screen.getByText('app')).toBeInTheDocument();
  });

  it('rever onboarding nas Configurações reabre o assistente e dispensar volta ao app sem refazer', () => {
    done('completed');
    render(<OnboardingGate><p>app</p></OnboardingGate>);
    expect(screen.getByText('app')).toBeInTheDocument();
    act(() => useStartupStore.getState().startReview());
    expect(screen.getByText('assistente')).toBeInTheDocument();
    fireEvent.click(screen.getByText('fechar'));
    expect(screen.getByText('app')).toBeInTheDocument();
    expect(useStartupStore.getState().onboarding.completedAt).toBe('2026-10-26T10:00:00.000Z');
  });

  it('personalização pendente aparece só com sessão válida; concluída ou pulada segue ao app', () => {
    done('pending');
    const view = render(<CactosAuthContext.Provider value={user}><PersonalizationGate><p>app</p></PersonalizationGate></CactosAuthContext.Provider>);
    expect(screen.getByText('personalização')).toBeInTheDocument();
    view.unmount();
    done('skipped');
    render(<CactosAuthContext.Provider value={user}><PersonalizationGate><p>app</p></PersonalizationGate></CactosAuthContext.Provider>);
    expect(screen.getByText('app')).toBeInTheDocument();
  });

  it('reabrir a personalização nas Configurações volta a exibir o assistente', () => {
    done('completed');
    const view = render(<CactosAuthContext.Provider value={user}><PersonalizationGate><p>app</p></PersonalizationGate></CactosAuthContext.Provider>);
    expect(screen.getByText('app')).toBeInTheDocument();
    act(() => useStartupStore.getState().reopenPersonalization());
    view.rerender(<CactosAuthContext.Provider value={user}><PersonalizationGate><p>app</p></PersonalizationGate></CactosAuthContext.Provider>);
    expect(screen.getByText('personalização')).toBeInTheDocument();
  });
});
