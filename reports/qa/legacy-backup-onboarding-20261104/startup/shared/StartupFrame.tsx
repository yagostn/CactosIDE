import type { ReactNode } from 'react';
import { BrandMark } from './BrandMark';

/**
 * Moldura única da primeira experiência: fundo preto com brilho verde e a logo oficial centralizada acima do cartão.
 * Usada pela apresentação, pelo login e por todas as etapas de configuração, para que o alinhamento seja idêntico.
 */
export function StartupFrame({ children, logoSize = 48, className = '' }: { children: ReactNode; logoSize?: number; className?: string }) {
  return (
    <main className="fr-shell" data-tauri-drag-region>
      <div className="fr-drag" data-tauri-drag-region />
      <div className={`fr-stack ${className}`.trim()}>
        <BrandMark size={logoSize} className="fr-logo" />
        {children}
      </div>
    </main>
  );
}
