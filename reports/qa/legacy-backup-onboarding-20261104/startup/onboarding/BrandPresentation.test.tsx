import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STARTUP_STORAGE_KEY, defaultStartupState } from '../startup-state';
import { useStartupStore } from '../startup-store';
import { OnboardingGate } from '../OnboardingGate';
import { BrandPresentation } from './BrandPresentation';

vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true }));
vi.mock('./FirstRunFlow', () => ({ FirstRunFlow: () => <div>fluxo de configuração</div> }));

describe('apresentação de marca', () => {
  beforeEach(() => {
    localStorage.clear();
    useStartupStore.setState({ ...defaultStartupState(), reviewing: false });
  });

  it('mostra a logo original, o nome, o botão principal e a opção de pular', () => {
    render(<BrandPresentation onStart={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Seu ambiente de desenvolvimento evoluiu.' })).toBeInTheDocument();
    expect(screen.getByText('Uma IDE. Múltiplos agentes. Um fluxo de trabalho.')).toBeInTheDocument();
    const logo = screen.getByRole('img', { name: 'Cactos' });
    expect(logo).toHaveAttribute('src', '/brand/cactos-mark-green.png');
    expect(screen.getByRole('button', { name: 'Começar' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Pular apresentação' })).toBeInTheDocument();
  });

  it('primeiro acesso: apresentação → fluxo; depois de vista não volta (persistido)', () => {
    const { unmount } = render(<OnboardingGate><div>app</div></OnboardingGate>);
    expect(screen.queryByText('fluxo de configuração')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Começar' }));
    expect(screen.getByText('fluxo de configuração')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(STARTUP_STORAGE_KEY)!).onboarding.presentedAt).toBeTruthy();
    unmount();
    render(<OnboardingGate><div>app</div></OnboardingGate>);
    expect(screen.getByText('fluxo de configuração')).toBeInTheDocument();
  });

  it('quem já concluiu o onboarding vai direto ao app, sem apresentação', () => {
    useStartupStore.setState({ onboarding: { ...defaultStartupState().onboarding, presentedAt: '2026-10-01T00:00:00.000Z', completedAt: '2026-10-01T00:00:00.000Z' } });
    render(<OnboardingGate><div>app</div></OnboardingGate>);
    expect(screen.getByText('app')).toBeInTheDocument();
  });

  it('"Rever introdução" pula a apresentação e abre direto o fluxo', () => {
    useStartupStore.setState({ onboarding: { ...defaultStartupState().onboarding, presentedAt: '2026-10-01T00:00:00.000Z', completedAt: '2026-10-01T00:00:00.000Z' }, reviewing: true });
    render(<OnboardingGate><div>app</div></OnboardingGate>);
    expect(screen.getByText('fluxo de configuração')).toBeInTheDocument();
  });
});
