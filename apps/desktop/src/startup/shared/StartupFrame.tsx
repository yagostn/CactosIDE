import type { ReactNode } from 'react';
import { BrandLogo, type BrandVariant } from './BrandLogo';

/**
 * Moldura única da primeira experiência: fundo preto com brilho verde e a logo completa centralizada acima do cartão.
 * Usada pela apresentação, pelo login e por todas as etapas, então tamanho, alinhamento e espaçamento são idênticos.
 */
export function StartupFrame({ children, logo = 'md', animateLogo = false, className = '' }: { children: ReactNode; logo?: BrandVariant; animateLogo?: boolean; className?: string }) {
  return (
    <main className="fr-shell" data-tauri-drag-region>
      <div className="fr-drag" data-tauri-drag-region />
      <div className={`fr-stack ${className}`.trim()}>
        <BrandLogo variant={logo} animated={animateLogo} className="fr-logo" />
        {children}
      </div>
    </main>
  );
}
