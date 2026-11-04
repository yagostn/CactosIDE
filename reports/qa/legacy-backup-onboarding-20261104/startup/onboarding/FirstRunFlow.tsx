import { useState } from 'react';
import { Bot, GitBranch, ListChecks, Plug } from 'lucide-react';
import { canFinishOnboarding, ONBOARDING_STEP_COUNT } from '../startup-state';
import { useStartupStore } from '../startup-store';
import { AgentDiscoveryStep } from './AgentDiscoveryStep';
import { GitHubSetupStep } from './GitHubSetupStep';
import { IntegrationsStep } from './IntegrationsStep';
import { OnboardingReview } from './OnboardingReview';
import { OnboardingStepShell } from './OnboardingStepShell';
import { CanvasIcon } from '../../components/shared/CanvasIcon';
import { WelcomeStep } from './WelcomeStep';

const COPY = [
  { icon: <CanvasIcon size={20} />, title: 'Bem-vindo ao Cactos IDE', description: 'Uma IDE. Múltiplos agentes. Um fluxo de trabalho. Antes de continuar, confirme como tratamos seus dados.' },
  { icon: <Bot size={20} />, title: 'Seus agentes de IA', description: 'Procuramos as CLIs suportadas neste computador. Você decide quais habilitar.' },
  { icon: <GitBranch size={20} />, title: 'Git e GitHub', description: 'Veja o que já está configurado e escolha como conectar sua conta.' },
  { icon: <Plug size={20} />, title: 'Integrações', description: 'Escolha conectores do Task Hub. Nada é obrigatório.' },
  { icon: <ListChecks size={20} />, title: 'Revisão', description: 'Confira suas escolhas. Você pode editar qualquer etapa antes de concluir.' },
] as const;

/** Assistente de 5 etapas exibido antes do login. O passo atual é persistido a cada avanço. */
export function FirstRunFlow({ onFinished, onDismiss }: { onFinished: () => void; onDismiss?: () => void }) {
  const step = useStartupStore((state) => state.onboarding.step);
  const setStep = useStartupStore((state) => state.setOnboardingStep);
  const consent = useStartupStore((state) => canFinishOnboarding(state));
  const complete = useStartupStore((state) => state.completeOnboarding);
  const [error, setError] = useState<string | null>(null);
  const copy = COPY[step];
  const last = step === ONBOARDING_STEP_COUNT - 1;

  const next = () => {
    setError(null);
    if (!last) return setStep(step + 1);
    if (!complete()) return setError('Aceite os termos e a privacidade na primeira etapa para concluir.');
    onFinished();
  };

  return (
    <main className="fr-shell" data-tauri-drag-region>
      <div className="fr-drag" data-tauri-drag-region />
      {onDismiss && <button type="button" className="fr-btn fr-btn--ghost fr-close" onClick={onDismiss}>Fechar</button>}
      <OnboardingStepShell
        step={step}
        total={ONBOARDING_STEP_COUNT}
        icon={copy.icon}
        title={copy.title}
        description={copy.description}
        onBack={step > 0 ? () => setStep(step - 1) : undefined}
        onNext={next}
        nextDisabled={(step === 0 && !consent) || (last && !consent)}
        nextLabel={last ? 'Concluir e continuar' : 'Continuar'}
        onSkip={step >= 1 && step <= 3 ? () => setStep(step + 1) : undefined}
        final={last}
      >
        {step === 0 && <WelcomeStep />}
        {step === 1 && <AgentDiscoveryStep />}
        {step === 2 && <GitHubSetupStep />}
        {step === 3 && <IntegrationsStep />}
        {step === 4 && <OnboardingReview onEdit={setStep} />}
        {error && <p role="alert" className="fr-error">{error}</p>}
      </OnboardingStepShell>
    </main>
  );
}
