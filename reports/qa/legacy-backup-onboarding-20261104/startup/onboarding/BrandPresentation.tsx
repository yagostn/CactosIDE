import { useEffect, useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import { StartupFrame } from '../shared/StartupFrame';

/**
 * Apresentação de produto do primeiro acesso (diferente da splash técnica de carregamento).
 * "Começar" e "Pular apresentação" apenas marcam a apresentação como vista: o próximo passo obrigatório pendente
 * (login ou configuração) é decidido por `resolveStartupPhase`, então pular nunca dispensa autenticação nem consentimentos.
 */
export function BrandPresentation({ onStart, onSkip }: { onStart: () => void; onSkip: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus({ preventScroll: true }), []);
  return (
    <StartupFrame logoSize={88} className="fr-brand">
      <p className="fr-eyebrow">CACTOS IDE</p>
      <h1 id="fr-brand-title" className="fr-brand-title">Seu código. Seus agentes. Tudo em sintonia.</h1>
      <p className="fr-brand-sub">O ambiente onde inteligência artificial, código e automação trabalham juntos para transformar a maneira como você desenvolve.</p>
      <div className="fr-brand-actions">
        <button ref={button} type="button" className="fr-btn fr-btn--primary fr-btn--lg" onClick={onStart}>Começar <ArrowRight size={15} aria-hidden /></button>
        <button type="button" className="fr-btn fr-btn--ghost fr-btn--lg" onClick={onSkip}>Pular apresentação</button>
      </div>
    </StartupFrame>
  );
}
