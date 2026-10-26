import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'secondary' | 'primary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: ReactNode;
};

/** Botão padrão: altura 30/24 px, foco visível, estados disabled/loading. Mapeia para as classes `cx-button`. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading = false, icon, className = '', disabled, children, type = 'button', ...rest },
  ref,
) {
  const classes = ['cx-button', variant !== 'secondary' && `cx-button--${variant}`, size === 'sm' && 'cx-button--sm', className].filter(Boolean).join(' ');
  return (
    <button ref={ref} type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <Loader2 size={13} className="cx-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});
