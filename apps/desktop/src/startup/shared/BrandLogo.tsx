/** Logo completa OFICIAL (símbolo + "Cactos IDE"), nunca redesenhada: o mesmo arquivo em todas as telas. */
export const BRAND_LOCKUP = '/brand/cactos-wordmark-green.png';

export type BrandVariant = 'hero' | 'md' | 'sm';
/** Largura em px por variante; a altura vem da proporção do arquivo (1505×420), então nada deforma. */
export const BRAND_WIDTH: Record<BrandVariant, number> = { hero: 340, md: 184, sm: 148 };
const RATIO = 420 / 1505;

/**
 * Componente único de marca. `hero` (apresentação), `md` (login e etapas) e `sm` (espaços apertados).
 * Com `animated`, o mesmo arquivo é desenhado em duas camadas recortadas (símbolo → nome) que entram em sequência
 * só com `opacity`/`transform`; sem `animated` (ou com movimento reduzido) aparece inteira, de imediato.
 */
export function BrandLogo({ variant = 'md', animated = false, className = '' }: { variant?: BrandVariant; animated?: boolean; className?: string }) {
  const width = BRAND_WIDTH[variant];
  const height = Math.round(width * RATIO);
  const classes = `cx-brand cx-brand--${variant} ${animated ? 'cx-brand--animated' : ''} ${className}`.trim();
  if (!animated) return <img className={classes} src={BRAND_LOCKUP} alt="Cactos IDE" width={width} height={height} draggable={false} />;
  return (
    <span className={classes} role="img" aria-label="Cactos IDE" style={{ width, height }}>
      <img className="cx-brand-layer cx-brand-symbol" src={BRAND_LOCKUP} alt="" aria-hidden width={width} height={height} draggable={false} />
      <img className="cx-brand-layer cx-brand-name" src={BRAND_LOCKUP} alt="" aria-hidden width={width} height={height} draggable={false} />
    </span>
  );
}
