import { create } from 'zustand';
import { writeJson } from '../lib/safe-storage';
import {
  LEGACY_ONBOARDING_KEY,
  ONBOARDING_STEP_COUNT,
  PERSONALIZATION_STEP_COUNT,
  STARTUP_STORAGE_KEY,
  canFinishOnboarding,
  defaultStartupState,
  parseStartupState,
  type OnboardingChoices,
  type PersonalizationStatus,
  type StartupState,
} from './startup-state';

function load(): StartupState {
  try {
    return parseStartupState(localStorage.getItem(STARTUP_STORAGE_KEY), localStorage.getItem(LEGACY_ONBOARDING_KEY));
  } catch {
    return defaultStartupState();
  }
}

type StartupStore = StartupState & {
  /** Reexibição do onboarding a partir das Configurações (transitório, não persistido). */
  reviewing: boolean;
  startReview: () => void;
  endReview: () => void;
  /** A apresentação de marca foi vista ou pulada. */
  markPresented: () => void;
  setOnboardingStep: (step: number) => void;
  updateChoices: (patch: Partial<OnboardingChoices>) => void;
  /** Idempotente: chamar duas vezes mantém a primeira data. */
  completeOnboarding: () => boolean;
  setPersonalizationStep: (step: number) => void;
  finishPersonalization: (status: Exclude<PersonalizationStatus, 'pending'>) => void;
  reopenPersonalization: () => void;
  reset: () => void;
};

const snapshot = (state: StartupStore): StartupState => ({ version: state.version, onboarding: state.onboarding, personalization: state.personalization });

export const useStartupStore = create<StartupStore>()((set, get) => {
  const commit = (patch: Partial<StartupState>) => {
    set(patch);
    writeJson(STARTUP_STORAGE_KEY, snapshot(get()));
  };
  return {
    ...load(),
    reviewing: false,
    startReview: () => set({ reviewing: true, onboarding: { ...get().onboarding, step: 0 } }),
    endReview: () => set({ reviewing: false }),
    markPresented: () => { if (!get().onboarding.presentedAt) commit({ onboarding: { ...get().onboarding, presentedAt: new Date().toISOString() } }); },
    setOnboardingStep: (step) => commit({ onboarding: { ...get().onboarding, step: Math.min(Math.max(step, 0), ONBOARDING_STEP_COUNT - 1) } }),
    updateChoices: (patch) => commit({ onboarding: { ...get().onboarding, choices: { ...get().onboarding.choices, ...patch } } }),
    completeOnboarding: () => {
      if (!canFinishOnboarding(snapshot(get()))) return false;
      if (get().onboarding.completedAt) return true;
      commit({ onboarding: { ...get().onboarding, completedAt: new Date().toISOString() } });
      window.dispatchEvent(new Event('cactos-ide:onboarding-completed'));
      return true;
    },
    setPersonalizationStep: (step) => commit({ personalization: { ...get().personalization, step: Math.min(Math.max(step, 0), PERSONALIZATION_STEP_COUNT - 1) } }),
    finishPersonalization: (status) => commit({ personalization: { status, step: 0, at: new Date().toISOString() } }),
    reopenPersonalization: () => commit({ personalization: { status: 'pending', step: 0, at: null } }),
    reset: () => commit(defaultStartupState()),
  };
});
