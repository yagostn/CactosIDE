import { useContext, type ReactNode } from 'react';
import { CactosAuthContext } from '../../components/AuthGate';
import { cactosAuthConfigured, cactosAuthRequired } from '../../lib/auth-client';
import { isTauriRuntime } from '../../lib/runtime';
import { resolveStartupPhase, STARTUP_SCHEMA_VERSION } from '../startup-state';
import { useStartupStore } from '../startup-store';
import { PersonalizationWizard } from './PersonalizationWizard';

/** Depois do login: mostra a personalização uma vez (ou até ser concluída/pulada). */
export function PersonalizationGate({ children }: { children: ReactNode }) {
  const user = useContext(CactosAuthContext);
  const onboarding = useStartupStore((snapshot) => snapshot.onboarding);
  const personalization = useStartupStore((snapshot) => snapshot.personalization);
  const phase = resolveStartupPhase({ state: { version: STARTUP_SCHEMA_VERSION, onboarding, personalization }, authRequired: cactosAuthRequired || cactosAuthConfigured, authenticated: user !== null });
  if (!isTauriRuntime || phase !== 'personalization') return <>{children}</>;
  return <PersonalizationWizard onDone={() => undefined} />;
}
