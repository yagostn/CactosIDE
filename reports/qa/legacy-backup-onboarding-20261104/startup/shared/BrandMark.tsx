/** Logo ORIGINAL da Cactos (arquivo `public/brand`, nunca redesenhado). Variantes só trocam o arquivo existente. */
export function BrandMark({ size = 64, className = '' }: { size?: number; className?: string }) {
  return <img className={`brand-mark ${className}`.trim()} src="/brand/cactos-mark-green.png" alt="Cactos" width={size} height={size} />;
}
