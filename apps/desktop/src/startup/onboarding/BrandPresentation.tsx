import { useEffect, useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import { MessageSquare, SquareTerminal } from 'lucide-react';
import { BrandMark } from '../shared/BrandMark';
import { CanvasIcon } from '../../components/shared/CanvasIcon';

/** Apresentação de produto do primeiro acesso (diferente da splash técnica de carregamento). Sem animação obrigatória. */
export function BrandPresentation({ onStart }: { onStart: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus({ preventScroll: true }), []);
  return (
    <main className="fr-shell" data-tauri-drag-region aria-labelledby="fr-brand-title">
      <div className="fr-drag" data-tauri-drag-region />
      <section className="fr-brand">
        <BrandMark size={72} className="fr-brand-mark" />
        <h1 id="fr-brand-title">Cactos <small>IDE</small></h1>
        <p>Canvas, terminal e agentes de IA no mesmo lugar, com você no controle.</p>
        <div className="fr-brand-actions">
          <button ref={button} type="button" className="fr-btn fr-btn--primary" onClick={onStart}>Começar configuração <ArrowRight size={14} aria-hidden /></button>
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
