import { create } from 'zustand';
import { LEGAL_LINKS } from '../lib/app-links';
import { writeJson } from '../lib/safe-storage';
import {
  LEGACY_ONBOARDING_KEY,
  ONBOARDING_STEP_COUNT,
  STARTUP_STORAGE_KEY,
  canFinishOnboarding,
  defaultStartupState,
  parseStartupState,
  stepIndex,
  SETUP_STEPS,
  type OnboardingChoices,
  type SetupStepId,
  type StartupState,
} from './startup-state';

function load(): StartupState {
  try {
    return parseStartupState(localStorage.getItem(STARTUP_STORAGE_KEY), localStorage.getItem(LEGACY_ONBOARDING_KEY));
  } catch {
    return defaultStartupState();
  }
}

/** Documentos legais só viram exigência quando a URL pública existe neste build (não se aceita documento inexistente). */
export const legalDocumentsPublished = (): boolean => Boolean(LEGAL_LINKS.terms || LEGAL_LINKS.privacy);

type StartupStore = StartupState & {
  /** Reexibição da configuração a partir das Configurações (transitório, não persistido). */
  reviewing: boolean;
  startReview: () => void;
  endReview: () => void;
  /** A apresentação de marca foi vista ou pulada. Não conclui nem dispensa login, consentimento ou configuração. */
  markPresented: () => void;
  setOnboardingStep: (step: number) => void;
  /** "Pular por enquanto": registra a etapa como adiada e avança. Não ativa nem conecta nada. */
  skipStep: (id: SetupStepId) => void;
  /** Sair de "adiada" ao concluir a etapa normalmente. */
  settleStep: (id: SetupStepId) => void;
  updateChoices: (patch: Partial<OnboardingChoices>) => void;
  /** Idempotente: chamar duas vezes mantém a primeira data. */
  completeOnboarding: () => boolean;
  /** Mantido pelas Configurações: reabre a configuração em "Aparência e editor". */
  reopenPersonalization: () => void;
  reset: () => void;
};

const snapshot = (state: StartupStore): StartupState => ({ version: state.version, onboarding: state.onboarding });
const clampStep = (step: number) => Math.min(Math.max(step, 0), ONBOARDING_STEP_COUNT - 1);

export const useStartupStore = create<StartupStore>()((set, get) => {
  const commit = (patch: Partial<StartupState>) => {
    set(patch);
    writeJson(STARTUP_STORAGE_KEY, snapshot(get()));
  };
  const loaded = load();
  // Persiste já no formato atual (migração do v2): a splash e as próximas execuções leem o mesmo registro.
  queueMicrotask(() => writeJson(STARTUP_STORAGE_KEY, loaded));
  return {
    ...loaded,
    reviewing: false,
    startReview: () => set({ reviewing: true, onboarding: { ...get().onboarding, step: 0 } }),
    endReview: () => set({ reviewing: false }),
    markPresented: () => {
      if (!get().onboarding.presentedAt) commit({ onboarding: { ...get().onboarding, presentedAt: new Date().toISOString() } });
    },
    setOnboardingStep: (step) => commit({ onboarding: { ...get().onboarding, step: clampStep(step) } }),
    skipStep: (id) => {
      const { onboarding } = get();
      const deferred = onboarding.choices.deferred.includes(id) ? onboarding.choices.deferred : [...onboarding.choices.deferred, id];
      commit({ onboarding: { ...onboarding, step: clampStep(stepIndex(id) + 1), choices: { ...onboarding.choices, deferred } } });
    },
    settleStep: (id) => {
      const { onboarding } = get();
      if (!onboarding.choices.deferred.includes(id)) return;
      commit({ onboarding: { ...onboarding, choices: { ...onboarding.choices, deferred: onboarding.choices.deferred.filter((item) => item !== id) } } });
    },
    updateChoices: (patch) => commit({ onboarding: { ...get().onboarding, choices: { ...get().onboarding.choices, ...patch } } }),
    completeOnboarding: () => {
      if (!canFinishOnboarding(snapshot(get()), legalDocumentsPublished())) return false;
      if (get().onboarding.completedAt) return true;
      commit({ onboarding: { ...get().onboarding, completedAt: new Date().toISOString() } });
      window.dispatchEvent(new Event('cactos-ide:onboarding-completed'));
      return true;
    },
    reopenPersonalization: () => set({ reviewing: true, onboarding: { ...get().onboarding, step: stepIndex('appearance') } }),
    reset: () => commit(defaultStartupState()),
  };
});

export { SETUP_STEPS };
