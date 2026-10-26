/**
 * Estado persistente e máquina de fases da primeira experiência.
 * Puro e sem React: a UI apenas reflete `resolveStartupPhase`.
 *
 * Ordem: onboarding (5 etapas) → autenticação → personalização → workspace.
 */

export const STARTUP_STORAGE_KEY = 'cactos-ide.startup.v2';
export const LEGACY_ONBOARDING_KEY = 'cactos-ide.onboarding.v1';
export const STARTUP_SCHEMA_VERSION = 2;
export const ONBOARDING_STEP_COUNT = 5;
export const PERSONALIZATION_STEP_COUNT = 5;

export type StartupPhase = 'presentation' | 'onboarding' | 'auth' | 'personalization' | 'workspace';
export type PersonalizationStatus = 'pending' | 'completed' | 'skipped';
export type GithubIntent = 'connect' | 'existing' | 'later' | null;
export type IntegrationIntent = 'wanted' | 'skipped';

export type OnboardingChoices = {
  /** Aceite dos termos e da privacidade desta versão (data ISO). */
  consentAcceptedAt: string | null;
  /** Revisar importação de configurações do VS Code depois do login (nada é importado sem prévia). */
  vscodeImport: boolean;
  githubIntent: GithubIntent;
  /** Intenções de conexão efetivadas somente depois do login, com consentimento. */
  integrations: Record<string, IntegrationIntent>;
  /** Reabrir o projeto mais recente ao iniciar. */
  restoreLastProject: boolean;
};

export type StartupState = {
  version: typeof STARTUP_SCHEMA_VERSION;
  /** `presentedAt`: a apresentação de marca já foi vista (ou pulada). Quem já concluiu o onboarding não a vê. */
  onboarding: { step: number; presentedAt: string | null; completedAt: string | null; choices: OnboardingChoices };
  personalization: { status: PersonalizationStatus; step: number; at: string | null };
};

export const DEFAULT_CHOICES: OnboardingChoices = {
  consentAcceptedAt: null,
  vscodeImport: false,
  githubIntent: null,
  integrations: {},
  restoreLastProject: true,
};

export function defaultStartupState(): StartupState {
  return {
    version: STARTUP_SCHEMA_VERSION,
    onboarding: { step: 0, presentedAt: null, completedAt: null, choices: { ...DEFAULT_CHOICES, integrations: {} } },
    personalization: { status: 'pending', step: 0, at: null },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const clampStep = (value: unknown, count: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 0), count - 1) : 0);
const isoOrNull = (value: unknown): string | null => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null);

function sanitizeChoices(value: unknown): OnboardingChoices {
  const base = { ...DEFAULT_CHOICES, integrations: {} as Record<string, IntegrationIntent> };
  if (!isRecord(value)) return base;
  const integrations: Record<string, IntegrationIntent> = {};
  if (isRecord(value.integrations)) {
    for (const [key, intent] of Object.entries(value.integrations)) {
      if (intent === 'wanted' || intent === 'skipped') integrations[key] = intent;
    }
  }
  return {
    consentAcceptedAt: isoOrNull(value.consentAcceptedAt),
    vscodeImport: value.vscodeImport === true,
    githubIntent: value.githubIntent === 'connect' || value.githubIntent === 'existing' || value.githubIntent === 'later' ? value.githubIntent : null,
    integrations,
    restoreLastProject: value.restoreLastProject !== false,
  };
}

/** Lê o estado persistido (v2), migra o v1 legado e descarta lixo sem lançar erro. */
export function parseStartupState(rawV2: string | null, rawV1: string | null = null): StartupState {
  const state = defaultStartupState();
  if (rawV2) {
    try {
      const parsed: unknown = JSON.parse(rawV2);
      if (isRecord(parsed) && isRecord(parsed.onboarding)) {
        state.onboarding = {
          step: clampStep(parsed.onboarding.step, ONBOARDING_STEP_COUNT),
          presentedAt: isoOrNull(parsed.onboarding.presentedAt) ?? isoOrNull(parsed.onboarding.completedAt),
          completedAt: isoOrNull(parsed.onboarding.completedAt),
          choices: sanitizeChoices(parsed.onboarding.choices),
        };
        if (isRecord(parsed.personalization)) {
          const status = parsed.personalization.status;
          state.personalization = {
            status: status === 'completed' || status === 'skipped' ? status : 'pending',
            step: clampStep(parsed.personalization.step, PERSONALIZATION_STEP_COUNT),
            at: isoOrNull(parsed.personalization.at),
          };
        }
        return state;
      }
    } catch {
      // cai para a migração / padrão
    }
  }
  if (rawV1) {
    try {
      const legacy: unknown = JSON.parse(rawV1);
      if (isRecord(legacy)) {
        if (legacy.completed === true) {
          // Quem já concluiu o onboarding antigo não o repete nem refaz a personalização.
          state.onboarding.completedAt = isoOrNull(legacy.completedAt) ?? new Date(0).toISOString();
          state.onboarding.presentedAt = state.onboarding.completedAt;
          state.personalization = { status: 'skipped', step: 0, at: state.onboarding.completedAt };
        } else {
          state.onboarding.presentedAt = new Date(0).toISOString(); // já havia começado o assistente antigo
          state.onboarding.step = clampStep(legacy.step, ONBOARDING_STEP_COUNT);
        }
      }
    } catch {
      // ignora v1 inválido
    }
  }
  return state;
}

export type PhaseInput = { state: StartupState; authRequired: boolean; authenticated: boolean };

/** Única fonte de verdade da fase atual; sem efeitos, sem redirecionamentos encadeados. */
export function resolveStartupPhase({ state, authRequired, authenticated }: PhaseInput): StartupPhase {
  if (!state.onboarding.completedAt) return state.onboarding.presentedAt ? 'onboarding' : 'presentation';
  if (authRequired && !authenticated) return 'auth';
  if (state.personalization.status === 'pending') return 'personalization';
  return 'workspace';
}

/** O onboarding só pode ser concluído com o consentimento da versão atual. */
export function canFinishOnboarding(state: StartupState): boolean {
  return state.onboarding.choices.consentAcceptedAt !== null;
}

export type PendingIntegration = { id: string };

/** Integrações que o usuário quis conectar e que ainda dependem de login/OAuth. */
export function pendingIntegrations(state: StartupState, connectedIds: string[]): string[] {
  return Object.entries(state.onboarding.choices.integrations)
    .filter(([id, intent]) => intent === 'wanted' && !connectedIds.includes(id))
    .map(([id]) => id);
}
