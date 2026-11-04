import { useEffect, useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import { StartupFrame } from '../shared/StartupFrame';

/**
 * Apresentação de produto do primeiro acesso (diferente da splash técnica de carregamento).
 * "Começar" e "Pular apresentação" apenas marcam a apresentação como vista: o próximo passo obrigatório pendente
 * (login ou configuração) é decidido por `resolveStartupPhase`, então pular nunca dispensa autenticação nem consentimentos.
 * A entrada é só visual (opacidade/transformação): os botões já funcionam e o foco já está em "Começar".
 */
export function BrandPresentation({ onStart, onSkip }: { onStart: () => void; onSkip: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus({ preventScroll: true }), []);
  return (
    <StartupFrame logo="hero" animateLogo className="fr-brand">
      <h1 id="fr-brand-title" className="fr-brand-title">Um novo jeito de desenvolver.</h1>
      <p className="fr-brand-sub">Seu código, seus projetos e seus agentes de IA trabalhando em sintonia. Tudo em um único ambiente, do planejamento à execução.</p>
      <div className="fr-brand-actions">
        <button ref={button} type="button" className="fr-btn fr-btn--primary fr-btn--lg" onClick={onStart}>Começar <ArrowRight size={15} aria-hidden /></button>
        <button type="button" className="fr-btn fr-btn--ghost fr-btn--lg" onClick={onSkip}>Pular apresentação</button>
      </div>
    </StartupFrame>
  );
}
