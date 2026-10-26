import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Tooltip } from './Tooltip';

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  label: string;
  shortcut?: string;
  active?: boolean;
  loading?: boolean;
  size?: 'sm' | 'md';
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  children: ReactNode;
};

/** Botão só com ícone: aria-label, tooltip, hit area e estados padronizados. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    shortcut,
    active = false,
    loading = false,
    size = 'md',
    tooltipSide,
    className = '',
    disabled,
    children,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>
      <button
        ref={ref}
        type={type}
        aria-label={label}
        aria-pressed={rest['aria-pressed']}
        disabled={disabled || loading}
        data-active={active || undefined}
        className={`cx-icon-button cx-icon-button--${size} ${className}`.trim()}
        {...rest}
      >
        {loading ? <Loader2 className="cx-spin" size={14} aria-hidden /> : children}
      </button>
    </Tooltip>
  );
});
