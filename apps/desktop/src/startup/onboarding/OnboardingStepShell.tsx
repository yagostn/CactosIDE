import type { ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { SETUP_STEPS } from '../startup-state';

export const STEP_TITLES = SETUP_STEPS.map((step) => step.label);

type Props = {
  step: number;
  total: number;
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
  onBack?: () => void;
  onNext: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  nextBusy?: boolean;
  /** `Pular por enquanto`: só nas etapas em que adiar é seguro. */
  onSkip?: () => void;
  final?: boolean;
  labels?: readonly string[];
  /** Largura do cartão (etapas com galerias usam o formato largo). */
  wide?: boolean;
};

/**
 * Casca comum das etapas: progresso `n de N`, título, ações consistentes e foco no título ao trocar de etapa.
 * O cartão cresce com o conteúdo e a página rola: nenhum botão fica fora da área visível.
 */
export function OnboardingStepShell({ step, total, icon, title, description, children, onBack, onNext, nextLabel, nextDisabled, nextBusy, onSkip, final, labels = STEP_TITLES, wide }: Props) {
  return (
    <section className="fr-card" data-wide={wide || undefined} aria-labelledby="fr-title">
      <header className="fr-head">
        <div className="fr-progress" role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step + 1} aria-label={`Etapa ${step + 1} de ${total}`}>
          {Array.from({ length: total }, (_, index) => <span key={index} data-state={index < step ? 'done' : index === step ? 'current' : 'todo'} />)}
        </div>
        <span className="fr-step-count">{step + 1} de {total} · {labels[step]}</span>
      </header>
      <div className="fr-title-row">
        <span className="fr-icon" aria-hidden>{icon}</span>
        <div>
          <h1 id="fr-title" tabIndex={-1} ref={(node) => node?.focus({ preventScroll: true })}>{title}</h1>
          <p>{description}</p>
        </div>
      </div>
      <div className="fr-body fr-step-motion" key={step}>{children}</div>
      <footer className="fr-foot">
        <button type="button" className="fr-btn fr-btn--ghost" onClick={onBack} disabled={!onBack}><ArrowLeft size={14} aria-hidden /> Voltar</button>
        <span className="fr-spacer" />
        {onSkip && <button type="button" className="fr-btn fr-btn--ghost" onClick={onSkip}>Pular por enquanto</button>}
        <button type="button" className="fr-btn fr-btn--primary" onClick={onNext} disabled={nextDisabled || nextBusy}>
          {nextBusy ? 'Salvando…' : nextLabel ?? 'Continuar'} {final ? <Check size={14} aria-hidden /> : <ArrowRight size={14} aria-hidden />}
        </button>
      </footer>
    </section>
  );
}
