import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

type MenuProps = {
  trigger: (props: {
    open: boolean;
    toggle: () => void;
    ref: React.RefObject<HTMLButtonElement | null>;
    menuId: string;
  }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'start' | 'end';
  placement?: 'bottom' | 'top';
  width?: number;
  label: string;
  /** Seletor de um ancestral cujo topo/base ancora o menu (ex.: o composer inteiro), para não cobrir o campo de digitação. */
  anchorSelector?: string;
};

/** Menu compacto: fecha com Esc/clique fora, navegação por setas, foco volta ao gatilho. */
export function Menu({ trigger, children, align = 'start', placement = 'bottom', width = 260, label, anchorSelector }: MenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [position, setPosition] = useState<CSSProperties | null>(null);

  // O menu é renderizado em um portal com posição fixa para não ser cortado por painéis com
  // overflow (sidebar, abas) e é mantido dentro da janela.
  useLayoutEffect(() => {
    if (!open || !rootRef.current) {
      setPosition(null);
      return;
    }
    const rect = rootRef.current.getBoundingClientRect();
    const anchor = (anchorSelector ? rootRef.current.closest(anchorSelector)?.getBoundingClientRect() : null) ?? rect;
    const margin = 8;
    const menuWidth = Math.min(width, window.innerWidth - margin * 2);
    const rawLeft = align === 'end' ? rect.right - menuWidth : rect.left;
    const left = Math.min(Math.max(margin, rawLeft), window.innerWidth - menuWidth - margin);
    const style: CSSProperties = { left, width: menuWidth };
    if (placement === 'top') {
      style.bottom = window.innerHeight - anchor.top + 4;
      style.maxHeight = Math.max(160, anchor.top - margin - 4);
    } else {
      style.top = anchor.bottom + 4;
      style.maxHeight = Math.max(160, window.innerHeight - anchor.bottom - margin - 4);
    }
    setPosition(style);
  }, [open, align, placement, width, anchorSelector]);

  useEffect(() => {
    if (open && position)
      menuRef.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus();
  }, [open, position]);

  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const onResize = () => setOpen(false);
    window.addEventListener('resize', onResize);
    document.addEventListener('mousedown', onPointer);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [
      ...(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []),
    ];
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
    items[(next + items.length) % items.length]?.focus();
  };

  return (
    <div ref={rootRef} className="cx-menu-root" onKeyDown={onKeyDown}>
      {trigger({ open, toggle: () => setOpen((current) => !current), ref: triggerRef, menuId })}
      {open &&
        position &&
        createPortal(
          <div ref={menuRef} id={menuId} role="menu" aria-label={label} className="cx-menu" style={position}>
            {children(close)}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function MenuItem({
  icon,
  children,
  trailing,
  onSelect,
  disabled,
  title,
  role = 'menuitem',
  checked,
  destructive = false,
}: {
  icon?: ReactNode;
  children: ReactNode;
  trailing?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  title?: string;
  role?: 'menuitem' | 'menuitemcheckbox' | 'menuitemradio';
  checked?: boolean;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === 'menuitem' ? undefined : Boolean(checked)}
      disabled={disabled}
      title={title}
      className={`cx-menu-item${destructive ? ' cx-menu-item--danger' : ''}`}
      onClick={onSelect}
    >
      {icon && <span className="cx-menu-item-icon">{icon}</span>}
      <span className="cx-menu-item-label">{children}</span>
      {trailing && <span className="cx-menu-item-trailing">{trailing}</span>}
    </button>
  );
}

export const MenuSeparator = () => <div role="separator" className="cx-menu-separator" />;
export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <div className="cx-menu-label">{children}</div>
);
