import type { ReactNode } from 'react';
import { isTauriRuntime } from '../lib/runtime';
import { BrandPresentation } from './onboarding/BrandPresentation';
import { FirstRunFlow } from './onboarding/FirstRunFlow';
import { useStartupStore } from './startup-store';

/**
 * Antes do login: enquanto o onboarding não estiver concluído, só o assistente de 5 etapas é exibido.
 * Também reexibe o assistente quando o usuário pede para revê-lo nas Configurações.
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const completedAt = useStartupStore((state) => state.onboarding.completedAt);
  const presentedAt = useStartupStore((state) => state.onboarding.presentedAt);
  const markPresented = useStartupStore((state) => state.markPresented);
  const reviewing = useStartupStore((state) => state.reviewing);
  const endReview = useStartupStore((state) => state.endReview);
  if (!isTauriRuntime || (completedAt && !reviewing)) return <>{children}</>;
  if (!presentedAt && !reviewing) return <BrandPresentation onStart={markPresented} />;
  return <FirstRunFlow onFinished={endReview} onDismiss={reviewing ? endReview : undefined} />;
}
