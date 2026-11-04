import { describe, expect, it } from 'vitest';
import { canFinishOnboarding, defaultStartupState, parseStartupState, pendingIntegrations, resolveStartupPhase, type StartupState } from './startup-state';

const completed = (patch: Partial<StartupState['personalization']> = {}): StartupState => {
  const state = defaultStartupState();
  state.onboarding.completedAt = '2026-10-26T10:00:00.000Z';
  state.personalization = { status: 'completed', step: 0, at: '2026-10-26T10:05:00.000Z', ...patch };
  return state;
};

describe('fases da primeira experiência', () => {
  it('primeira execução: apresentação → onboarding → auth → personalização → workspace, sem pular nem repetir', () => {
    const state = defaultStartupState();
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: false })).toBe('presentation');
    state.onboarding.presentedAt = '2026-10-26T09:59:00.000Z';
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: false })).toBe('onboarding');
    state.onboarding.completedAt = '2026-10-26T10:00:00.000Z';
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: false })).toBe('auth');
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: true })).toBe('personalization');
    state.personalization.status = 'skipped';
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: true })).toBe('workspace');
  });

  it('reabertura autenticada não refaz onboarding; sem sessão vai ao login e preserva preferências', () => {
    expect(resolveStartupPhase({ state: completed(), authRequired: true, authenticated: true })).toBe('workspace');
    const loggedOut = completed();
    expect(resolveStartupPhase({ state: loggedOut, authRequired: true, authenticated: false })).toBe('auth');
    expect(loggedOut.personalization.status).toBe('completed');
  });

  it('sem autenticação exigida (dev/offline configurado) vai direto à personalização', () => {
    const state = completed({ status: 'pending' });
    expect(resolveStartupPhase({ state, authRequired: false, authenticated: false })).toBe('personalization');
  });

  it('migra o onboarding v1 concluído sem repetir assistentes e retoma o passo do v1 incompleto', () => {
    const done = parseStartupState(null, JSON.stringify({ completed: true, completedAt: '2026-10-01T00:00:00.000Z' }));
    expect(done.onboarding.completedAt).toBe('2026-10-01T00:00:00.000Z');
    expect(done.onboarding.presentedAt).toBe('2026-10-01T00:00:00.000Z');
    expect(resolveStartupPhase({ state: done, authRequired: false, authenticated: false })).toBe('workspace');
    const partial = parseStartupState(null, JSON.stringify({ step: 3 }));
    expect(partial.onboarding).toMatchObject({ step: 3, completedAt: null });
    expect(partial.onboarding.presentedAt).not.toBeNull();
    expect(resolveStartupPhase({ state: partial, authRequired: false, authenticated: false })).toBe('onboarding');
  });

  it('descarta JSON corrompido, passos fora do intervalo e escolhas inválidas', () => {
    expect(parseStartupState('{{{')).toEqual(defaultStartupState());
    const state = parseStartupState(JSON.stringify({ onboarding: { step: 99, completedAt: 'lixo', choices: { vscodeImport: 'sim', integrations: { trello: 'wanted', x: 'hack' }, githubIntent: 'zzz', } } }));
    expect(state.onboarding.step).toBe(4);
    expect(state.onboarding.completedAt).toBeNull();
    expect(state.onboarding.choices).toMatchObject({ vscodeImport: false, integrations: { trello: 'wanted' }, githubIntent: null });
  });

  it('só conclui com consentimento e lista integrações pendentes ainda não conectadas', () => {
    const state = defaultStartupState();
    expect(canFinishOnboarding(state)).toBe(false);
    state.onboarding.choices.consentAcceptedAt = '2026-10-26T10:00:00.000Z';
    expect(canFinishOnboarding(state)).toBe(true);
    state.onboarding.choices.integrations = { trello: 'wanted', notion: 'wanted', github: 'skipped' };
    expect(pendingIntegrations(state, ['notion'])).toEqual(['trello']);
  });
});

describe('sem host padrão', () => {
  it('o estado não tem mais o campo host e ignora valores antigos persistidos', () => {
    expect(defaultStartupState().onboarding.choices).not.toHaveProperty('host');
    const state = parseStartupState(JSON.stringify({ onboarding: { step: 1, completedAt: null, choices: { host: 'ssh-9' } } }));
    expect(state.onboarding.choices).not.toHaveProperty('host');
  });
  it('quem concluiu o onboarding v2 sem presentedAt não vê a apresentação', () => {
    const state = parseStartupState(JSON.stringify({ onboarding: { step: 4, completedAt: '2026-10-20T10:00:00.000Z', choices: {} }, personalization: { status: 'completed' } }));
    expect(state.onboarding.presentedAt).toBe('2026-10-20T10:00:00.000Z');
    expect(resolveStartupPhase({ state, authRequired: false, authenticated: false })).toBe('workspace');
  });
});
