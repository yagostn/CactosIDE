import { useEffect, useState } from 'react';
import { Bot, Check, Link2, Palette, SquareTerminal } from 'lucide-react';
import { BrandMark } from '../shared/BrandMark';
import { StartupFrame } from '../shared/StartupFrame';
import { AppearanceEditorStep } from '../personalization/PersonalizationWizard';
import { TerminalStep } from '../personalization/TerminalStep';
import { canFinishOnboarding, ONBOARDING_STEP_COUNT, SETUP_STEPS } from '../startup-state';
import { legalDocumentsPublished, useStartupStore } from '../startup-store';
import { AgentDiscoveryStep } from './AgentDiscoveryStep';
import { ConnectionsStep } from './ConnectionsStep';
import { OnboardingReview } from './OnboardingReview';
import { OnboardingStepShell } from './OnboardingStepShell';
import { WelcomeStep } from './WelcomeStep';

const COPY = [
  { icon: <BrandMark size={24} />, title: 'Bem-vindo ao seu novo ambiente.', description: 'Vamos preparar o Cactos IDE para você. Em poucos passos, seu ambiente estará pronto para desenvolver com inteligência artificial.' },
  { icon: <Palette size={20} />, title: 'Aparência e editor', description: 'Tema da interface e do código, fonte e comportamento. A escolha vale no editor real.' },
  { icon: <SquareTerminal size={20} />, title: 'Terminal', description: 'Tema, fonte e cursor do terminal integrado, com prévia ao vivo.' },
  { icon: <Bot size={20} />, title: 'Conecte seus agentes de IA', description: 'Detectamos as ferramentas disponíveis no seu computador. Escolha quais deseja utilizar.' },
  { icon: <Link2 size={20} />, title: 'Conecte suas ferramentas', description: 'Centralize seus projetos, tarefas e serviços em um único ambiente. Tudo é opcional.' },
  { icon: <Check size={20} />, title: 'Seu ambiente está pronto.', description: 'Suas preferências foram configuradas. Agora é hora de criar, desenvolver e orquestrar.' },
] as const;

/**
 * Configuração inicial (6 etapas), exibida DEPOIS do login. O passo atual é persistido a cada avanço, então fechar o app
 * no meio retoma exatamente de onde parou. Pular nunca ativa nem conecta nada e só é permitido nas etapas opcionais.
 */
export function FirstRunFlow({ onFinished, onDismiss }: { onFinished: () => void; onDismiss?: () => void }) {
  const step = useStartupStore((state) => state.onboarding.step);
  const setStep = useStartupStore((state) => state.setOnboardingStep);
  const skipStep = useStartupStore((state) => state.skipStep);
  const settleStep = useStartupStore((state) => state.settleStep);
  const canFinish = useStartupStore((state) => canFinishOnboarding(state, legalDocumentsPublished()));
  const complete = useStartupStore((state) => state.completeOnboarding);
  const [error, setError] = useState<string | null>(null);
  const meta = SETUP_STEPS[step];
  const copy = COPY[step];
  const last = step === ONBOARDING_STEP_COUNT - 1;

  // Cada etapa começa no topo: a página rola (o cartão cresce com o conteúdo) e o foco de leitura volta ao título.
  useEffect(() => { document.querySelector('.fr-shell')?.scrollTo?.({ top: 0 }); }, [step]);

  const next = () => {
    setError(null);
    settleStep(meta.id);
    if (!last) return setStep(step + 1);
    if (!complete()) return setError('Aceite os documentos legais na primeira etapa para concluir.');
    onFinished();
  };

  return (
    <StartupFrame>
      {onDismiss && <button type="button" className="fr-btn fr-btn--ghost fr-close" onClick={onDismiss}>Fechar</button>}
      <OnboardingStepShell
        step={step}
        total={ONBOARDING_STEP_COUNT}
        icon={copy.icon}
        title={copy.title}
        description={copy.description}
        wide={step === 1 || step === 2 || step === 3 || step === 4}
        onBack={step > 0 ? () => setStep(step - 1) : undefined}
        onNext={next}
        nextDisabled={(step === 0 || last) && !canFinish}
        nextLabel={last ? 'Entrar no Cactos IDE' : 'Continuar'}
        onSkip={meta.optional ? () => skipStep(meta.id) : undefined}
        final={last}
      >
        {step === 0 && <WelcomeStep />}
        {step === 1 && <AppearanceEditorStep />}
        {step === 2 && <TerminalStep />}
        {step === 3 && <AgentDiscoveryStep />}
        {step === 4 && <ConnectionsStep />}
        {step === 5 && <OnboardingReview onEdit={setStep} />}
        {error && <p role="alert" className="fr-error">{error}</p>}
      </OnboardingStepShell>
    </StartupFrame>
  );
}
