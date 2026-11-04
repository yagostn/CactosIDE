import { describe, expect, it } from 'vitest';
import { canFinishOnboarding, defaultStartupState, ONBOARDING_STEP_COUNT, parseStartupState, pendingIntegrations, resolveStartupPhase, SETUP_STEPS, STARTUP_SCHEMA_VERSION, type StartupState } from './startup-state';

const completed = (): StartupState => {
  const state = defaultStartupState();
  state.onboarding.completedAt = '2026-10-26T10:00:00.000Z';
  return state;
};

describe('fases da primeira experiência', () => {
  it('primeira execução: apresentação → login → configuração → workspace, sem pular nem repetir', () => {
    const state = defaultStartupState();
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: false })).toBe('presentation');
    state.onboarding.presentedAt = '2026-10-26T09:59:00.000Z';
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: false })).toBe('auth');
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: true })).toBe('onboarding');
    state.onboarding.completedAt = '2026-10-26T10:00:00.000Z';
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: true })).toBe('workspace');
  });

  it('"Pular apresentação" só marca a apresentação como vista: login e configuração continuam obrigatórios', () => {
    const state = defaultStartupState();
    state.onboarding.presentedAt = '2026-10-26T09:59:00.000Z'; // efeito de markPresented()
    expect(state.onboarding.completedAt).toBeNull();
    expect(resolveStartupPhase({ state, authRequired: true, authenticated: false })).toBe('auth');
    expect(resolveStartupPhase({ state, authRequired: false, authenticated: false })).toBe('onboarding');
  });

  it('sem autenticação exigida (build local) vai direto da apresentação à configuração', () => {
    const state = defaultStartupState();
    state.onboarding.presentedAt = '2026-10-26T09:59:00.000Z';
    expect(resolveStartupPhase({ state, authRequired: false, authenticated: false })).toBe('onboarding');
  });

  it('reabertura autenticada não refaz a configuração; sem sessão vai ao login e preserva as escolhas', () => {
    expect(resolveStartupPhase({ state: completed(), authRequired: true, authenticated: true })).toBe('workspace');
    const loggedOut = completed();
    loggedOut.onboarding.choices.githubIntent = 'later';
    expect(resolveStartupPhase({ state: loggedOut, authRequired: true, authenticated: false })).toBe('auth');
    expect(loggedOut.onboarding.choices.githubIntent).toBe('later');
  });

  it('tem 6 etapas, sem importação do VS Code, e só as opcionais podem ser puladas', () => {
    expect(ONBOARDING_STEP_COUNT).toBe(6);
    expect(SETUP_STEPS.map((step) => step.id)).toEqual(['welcome', 'appearance', 'terminal', 'agents', 'connections', 'summary']);
    expect(SETUP_STEPS.filter((step) => !step.optional).map((step) => step.id)).toEqual(['welcome', 'summary']);
  });
});

describe('persistência e migração', () => {
  it('migra o onboarding v1 concluído sem repetir assistentes e retoma o v1 incompleto', () => {
    const done = parseStartupState(null, JSON.stringify({ completed: true, completedAt: '2026-10-01T00:00:00.000Z' }));
    expect(done.onboarding.completedAt).toBe('2026-10-01T00:00:00.000Z');
    expect(resolveStartupPhase({ state: done, authRequired: false, authenticated: false })).toBe('workspace');
    const partial = parseStartupState(null, JSON.stringify({ step: 3 }));
    expect(partial.onboarding).toMatchObject({ step: 0, completedAt: null });
    expect(partial.onboarding.presentedAt).not.toBeNull();
  });

  it('migra o v2: quem concluiu não repete; quem estava no meio cai na etapa equivalente; escolhas são preservadas', () => {
    const finished = parseStartupState(JSON.stringify({ version: 2, onboarding: { step: 4, completedAt: '2026-10-20T10:00:00.000Z', choices: {} }, personalization: { status: 'pending' } }));
    expect(finished.version).toBe(STARTUP_SCHEMA_VERSION);
    expect(finished.onboarding.presentedAt).toBe('2026-10-20T10:00:00.000Z');
    expect(resolveStartupPhase({ state: finished, authRequired: true, authenticated: true })).toBe('workspace');
    // v2: 0 boas-vindas, 1 agentes, 2 GitHub, 3 integrações, 4 revisão → v3: 0, 3 (agentes), 4 (conexões), 4, 5 (resumo)
    const at = (step: number) => parseStartupState(JSON.stringify({ version: 2, onboarding: { step, presentedAt: '2026-10-20T10:00:00.000Z', completedAt: null, choices: { githubIntent: 'later', integrations: { trello: 'wanted' } } } })).onboarding;
    expect([0, 1, 2, 3, 4].map((step) => at(step).step)).toEqual([0, 3, 4, 4, 5]);
    expect(at(1).choices).toMatchObject({ githubIntent: 'later', integrations: { trello: 'wanted' } });
  });

  it('retoma exatamente a etapa e as etapas adiadas salvas no v3', () => {
    const state = parseStartupState(JSON.stringify({ version: 3, onboarding: { step: 3, presentedAt: '2026-10-26T09:59:00.000Z', completedAt: null, choices: { deferred: ['terminal', 'appearance', 'terminal', 'inexistente'] } } }));
    expect(state.onboarding.step).toBe(3);
    expect(state.onboarding.choices.deferred).toEqual(['terminal', 'appearance']);
  });

  it('descarta JSON corrompido, passos fora do intervalo e escolhas inválidas', () => {
    expect(parseStartupState('{{{')).toEqual(defaultStartupState());
    const state = parseStartupState(JSON.stringify({ version: 3, onboarding: { step: 99, completedAt: 'lixo', choices: { integrations: { trello: 'wanted', x: 'hack' }, githubIntent: 'zzz', deferred: 'x' } } }));
    expect(state.onboarding.step).toBe(ONBOARDING_STEP_COUNT - 1);
    expect(state.onboarding.completedAt).toBeNull();
    expect(state.onboarding.choices).toMatchObject({ integrations: { trello: 'wanted' }, githubIntent: null, deferred: [] });
  });
});

describe('consentimento e integrações', () => {
  it('exige aceite quando há documentos publicados e nada quando não há', () => {
    const state = defaultStartupState();
    expect(canFinishOnboarding(state)).toBe(false);
    expect(canFinishOnboarding(state, false)).toBe(true);
    state.onboarding.choices.consentAcceptedAt = '2026-10-26T10:00:00.000Z';
    expect(canFinishOnboarding(state)).toBe(true);
  });

  it('lista integrações desejadas ainda não conectadas', () => {
    const state = defaultStartupState();
    state.onboarding.choices.integrations = { trello: 'wanted', notion: 'wanted', github: 'skipped' };
    expect(pendingIntegrations(state, ['notion'])).toEqual(['trello']);
  });
});
