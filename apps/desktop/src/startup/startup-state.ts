/**
 * Estado persistente e máquina de fases da primeira experiência.
 * Puro e sem React: a UI apenas reflete `resolveStartupPhase`.
 *
 * Ordem: apresentação → login → configuração inicial (6 etapas) → workspace.
 *
 * Versionamento: a chave de armazenamento mantém o nome histórico (`.v2`) para que a splash e quem já concluiu o
 * onboarding continuem sendo reconhecidos; o formato é identificado por `version`. O v2 (onboarding de 5 etapas + personalização
 * pós-login) é migrado sem repetir o onboarding de quem já o concluiu.
 */

export const STARTUP_STORAGE_KEY = 'cactos-ide.startup.v2';
export const LEGACY_ONBOARDING_KEY = 'cactos-ide.onboarding.v1';
export const STARTUP_SCHEMA_VERSION = 3;

/** Etapas da configuração inicial (posição = índice persistido em `onboarding.step`). */
export const SETUP_STEPS = [
  { id: 'welcome', label: 'Boas-vindas', optional: false },
  { id: 'appearance', label: 'Aparência e editor', optional: true },
  { id: 'terminal', label: 'Terminal', optional: true },
  { id: 'agents', label: 'Agentes de IA', optional: true },
  { id: 'connections', label: 'Conexões', optional: true },
  { id: 'summary', label: 'Resumo', optional: false },
] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number]['id'];
export const ONBOARDING_STEP_COUNT = SETUP_STEPS.length;
export const stepIndex = (id: SetupStepId): number => SETUP_STEPS.findIndex((step) => step.id === id);

export type StartupPhase = 'presentation' | 'auth' | 'onboarding' | 'workspace';
export type GithubIntent = 'connect' | 'existing' | 'later' | null;
export type IntegrationIntent = 'wanted' | 'skipped';

export type OnboardingChoices = {
  /** Aceite dos documentos legais publicados (data ISO). `null` também quando nenhum documento está publicado. */
  consentAcceptedAt: string | null;
  /** LEGADO: lembrete de quem optou pela importação do VS Code no onboarding antigo. A etapa não existe mais; o campo só permite dispensar o lembrete. */
  vscodeImport: boolean;
  githubIntent: GithubIntent;
  /** Intenções de conexão que dependem de autorização posterior. Nada aqui significa "conectado". */
  integrations: Record<string, IntegrationIntent>;
  /** Etapas opcionais adiadas pelo usuário ("Pular por enquanto"); nada é ativado por pular. */
  deferred: SetupStepId[];
  /** Reabrir o projeto mais recente ao iniciar. */
  restoreLastProject: boolean;
};

export type StartupState = {
  version: typeof STARTUP_SCHEMA_VERSION;
  /** `presentedAt`: a apresentação de marca já foi vista (ou pulada). Quem já concluiu o onboarding não a vê. */
  onboarding: { step: number; presentedAt: string | null; completedAt: string | null; choices: OnboardingChoices };
};

export const DEFAULT_CHOICES: OnboardingChoices = {
  consentAcceptedAt: null,
  vscodeImport: false,
  githubIntent: null,
  integrations: {},
  deferred: [],
  restoreLastProject: true,
};

export function defaultStartupState(): StartupState {
  return {
    version: STARTUP_SCHEMA_VERSION,
    onboarding: { step: 0, presentedAt: null, completedAt: null, choices: { ...DEFAULT_CHOICES, integrations: {}, deferred: [] } },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const clampStep = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 0), ONBOARDING_STEP_COUNT - 1) : 0);
const isoOrNull = (value: unknown): string | null => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null);
const stepIds = new Set<string>(SETUP_STEPS.map((step) => step.id));

function sanitizeChoices(value: unknown): OnboardingChoices {
  const base = { ...DEFAULT_CHOICES, integrations: {} as Record<string, IntegrationIntent>, deferred: [] as SetupStepId[] };
  if (!isRecord(value)) return base;
  const integrations: Record<string, IntegrationIntent> = {};
  if (isRecord(value.integrations)) {
    for (const [key, intent] of Object.entries(value.integrations)) {
      if (intent === 'wanted' || intent === 'skipped') integrations[key] = intent;
    }
  }
  const deferred = Array.isArray(value.deferred)
    ? [...new Set(value.deferred.filter((id): id is SetupStepId => typeof id === 'string' && stepIds.has(id)))]
    : [];
  return {
    consentAcceptedAt: isoOrNull(value.consentAcceptedAt),
    vscodeImport: value.vscodeImport === true,
    githubIntent: value.githubIntent === 'connect' || value.githubIntent === 'existing' || value.githubIntent === 'later' ? value.githubIntent : null,
    integrations,
    deferred,
    restoreLastProject: value.restoreLastProject !== false,
  };
}

/** Posição das etapas do onboarding v2 (boas-vindas, agentes, GitHub, integrações, revisão) no fluxo atual. */
const V2_STEP_MAP = [0, 3, 4, 4, 5] as const;

/** Lê o estado persistido (v3 ou v2), migra o v1 legado e descarta lixo sem lançar erro. */
export function parseStartupState(rawCurrent: string | null, rawV1: string | null = null): StartupState {
  const state = defaultStartupState();
  if (rawCurrent) {
    try {
      const parsed: unknown = JSON.parse(rawCurrent);
      if (isRecord(parsed) && isRecord(parsed.onboarding)) {
        const legacyV2 = parsed.version !== STARTUP_SCHEMA_VERSION;
        const rawStep = typeof parsed.onboarding.step === 'number' ? Math.trunc(parsed.onboarding.step) : 0;
        state.onboarding = {
          step: legacyV2 ? V2_STEP_MAP[Math.min(Math.max(rawStep, 0), V2_STEP_MAP.length - 1)] : clampStep(parsed.onboarding.step),
          presentedAt: isoOrNull(parsed.onboarding.presentedAt) ?? isoOrNull(parsed.onboarding.completedAt),
          completedAt: isoOrNull(parsed.onboarding.completedAt),
          choices: sanitizeChoices(parsed.onboarding.choices),
        };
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
          // Quem já concluiu o onboarding antigo não o repete.
          state.onboarding.completedAt = isoOrNull(legacy.completedAt) ?? new Date(0).toISOString();
          state.onboarding.presentedAt = state.onboarding.completedAt;
        } else {
          state.onboarding.presentedAt = new Date(0).toISOString(); // já havia começado o assistente antigo
          state.onboarding.step = 0;
        }
      }
    } catch {
      // ignora v1 inválido
    }
  }
  return state;
}

export type PhaseInput = { state: StartupState; authRequired: boolean; authenticated: boolean };

/**
 * Única fonte de verdade da fase atual; sem efeitos, sem redirecionamentos encadeados.
 * "Pular apresentação" só marca a apresentação como vista: a próxima etapa obrigatória pendente (login ou configuração)
 * continua sendo exigida.
 */
export function resolveStartupPhase({ state, authRequired, authenticated }: PhaseInput): StartupPhase {
  const { completedAt, presentedAt } = state.onboarding;
  if (!completedAt && !presentedAt) return 'presentation';
  if (authRequired && !authenticated) return 'auth';
  return completedAt ? 'workspace' : 'onboarding';
}

/** O onboarding só conclui com o aceite dos documentos legais publicados; sem documentos publicados, nada a aceitar. */
export function canFinishOnboarding(state: StartupState, legalDocumentsPublished = true): boolean {
  return !legalDocumentsPublished || state.onboarding.choices.consentAcceptedAt !== null;
}

export type PendingIntegration = { id: string };

/** Integrações que o usuário quis conectar e que ainda dependem de login/OAuth. */
export function pendingIntegrations(state: StartupState, connectedIds: string[]): string[] {
  return Object.entries(state.onboarding.choices.integrations)
    .filter(([id, intent]) => intent === 'wanted' && !connectedIds.includes(id))
    .map(([id]) => id);
}
