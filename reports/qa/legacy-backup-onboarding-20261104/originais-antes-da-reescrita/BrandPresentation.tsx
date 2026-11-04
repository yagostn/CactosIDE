import { useEffect, useRef } from 'react';
import { ArrowRight, MessageSquare, SquareTerminal } from 'lucide-react';
import { CanvasIcon } from '../../components/shared/CanvasIcon';
import { BrandMark } from '../shared/BrandMark';
import { FlowStage } from './FlowStage';

/** Apresentação de produto do primeiro acesso (diferente da splash técnica de carregamento). Sem animação obrigatória. */
export function BrandPresentation({ onStart }: { onStart: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus({ preventScroll: true }), []);
  return (
    <main className="fr-shell" data-tauri-drag-region aria-labelledby="fr-brand-title">
      <div className="fr-drag" data-tauri-drag-region />
      <section className="fr-brand">
        <BrandMark size={72} className="fr-brand-mark" />
        <p className="fr-eyebrow">CACTOS IDE</p>
        <h1 id="fr-brand-title">Seu ambiente de desenvolvimento evoluiu.</h1>
        <p>Uma IDE. Múltiplos agentes. Um fluxo de trabalho.</p>
        <FlowStage />
        <div className="fr-brand-actions">
          <button ref={button} type="button" className="fr-btn fr-btn--primary" onClick={onStart}>Começar <ArrowRight size={14} aria-hidden /></button>
          <button type="button" className="fr-btn fr-btn--ghost" onClick={onStart}>Pular apresentação</button>
        </div>
        <div className="fr-brand-pillars" aria-hidden>
          <span><CanvasIcon size={14} /> Canvas</span>
          <span><SquareTerminal size={14} /> Terminal</span>
          <span><MessageSquare size={14} /> Chat</span>
        </div>
      </section>
    </main>
  );
}
