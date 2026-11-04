import type { ReactNode } from 'react';
import { isTauriRuntime } from '../lib/runtime';
import { FirstRunFlow } from './onboarding/FirstRunFlow';
import { useStartupStore } from './startup-store';

/**
 * Depois do login: a configuração inicial (6 etapas) até ser concluída. Também reaparece quando o usuário pede para
 * revê-la nas Configurações. Como fica dentro do `AuthGate`, só roda com sessão válida quando o build exige login.
 */
export function SetupGate({ children }: { children: ReactNode }) {
  const completedAt = useStartupStore((state) => state.onboarding.completedAt);
  const reviewing = useStartupStore((state) => state.reviewing);
  const endReview = useStartupStore((state) => state.endReview);
  if (!isTauriRuntime || (completedAt && !reviewing)) return <>{children}</>;
  return <FirstRunFlow onFinished={endReview} onDismiss={reviewing ? endReview : undefined} />;
}
