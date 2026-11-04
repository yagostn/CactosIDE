import type { ReactNode } from 'react';
import { isTauriRuntime } from '../lib/runtime';
import { BrandPresentation } from './onboarding/BrandPresentation';
import { useStartupStore } from './startup-store';

/**
 * Primeira camada depois da splash: a apresentação de marca, uma única vez. Em seguida vêm o login (`AuthGate`) e a
 * configuração inicial (`SetupGate`). Quem já viu ou concluiu o onboarding nunca a revê.
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const presentedAt = useStartupStore((state) => state.onboarding.presentedAt);
  const completedAt = useStartupStore((state) => state.onboarding.completedAt);
  const reviewing = useStartupStore((state) => state.reviewing);
  const markPresented = useStartupStore((state) => state.markPresented);
  if (!isTauriRuntime || presentedAt || completedAt || reviewing) return <>{children}</>;
  return <BrandPresentation onStart={markPresented} onSkip={markPresented} />;
}
