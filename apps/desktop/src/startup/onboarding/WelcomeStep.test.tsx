import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultStartupState, canFinishOnboarding } from '../startup-state';
import { legalDocumentsPublished, useStartupStore } from '../startup-store';
import { WelcomeStep } from './WelcomeStep';

vi.mock('../setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../setup-service')>()), scanEnvironment: vi.fn().mockResolvedValue({ environmentKey: 'local', os: 'linux', architecture: 'x86_64', shell: '/usr/bin/fish', agents: [], git: null, gh: null }) }));
vi.mock('../../lib/app-links', () => ({ openAppLink: vi.fn(), LEGAL_LINKS: { terms: null, privacy: null } }));

describe('WelcomeStep sem documentos legais publicados', () => {
  beforeEach(() => useStartupStore.setState({ ...defaultStartupState(), reviewing: false }));

  it('trata como pendência de publicação: sem checkbox, sem aceite registrado e sem bloquear', async () => {
    render(<WelcomeStep />);
    expect(await screen.findByText(/linux · x86_64/)).toBeInTheDocument();
    expect(screen.getByText(/Pendência de publicação/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(useStartupStore.getState().onboarding.choices.consentAcceptedAt).toBeNull();
    expect(legalDocumentsPublished()).toBe(false);
    expect(canFinishOnboarding(useStartupStore.getState(), legalDocumentsPublished())).toBe(true);
    expect(useStartupStore.getState().completeOnboarding()).toBe(true);
    expect(useStartupStore.getState().onboarding.choices.consentAcceptedAt).toBeNull();
  });
});
