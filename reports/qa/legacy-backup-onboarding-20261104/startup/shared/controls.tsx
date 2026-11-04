import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, ChevronDown, Minus, Plus } from 'lucide-react';

/** Controles da primeira experiência: altura única (36px), foco visível e teclado completo. Sem `<select>` nativo. */

export type SelectOption<T extends string | number> = { value: T; label: string; hint?: string; style?: CSSProperties };

/** Lista suspensa acessível (combobox + listbox): ↑/↓/Home/End navegam, Enter/Espaço escolhem, Esc fecha, digitar salta para a opção. */
export function Select<T extends string | number>({ label, value, options, onChange, disabled }: { label: string; value: T; options: SelectOption<T>[]; onChange: (value: T) => void; disabled?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const [active, setActive] = useState(selectedIndex);
  const root = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const current = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const show = () => { setActive(selectedIndex); setOpen(true); };
  const choose = (index: number) => {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const last = options.length - 1;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) { event.preventDefault(); show(); }
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); setOpen(false); return; }
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive((index) => Math.min(index + 1, last)); return; }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); return; }
    if (event.key === 'Home') { event.preventDefault(); setActive(0); return; }
    if (event.key === 'End') { event.preventDefault(); setActive(last); return; }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(active); return; }
    if (event.key === 'Tab') { setOpen(false); return; }
    if (event.key.length === 1) {
      const now = Date.now();
      typed.current = { text: now - typed.current.at > 700 ? event.key.toLowerCase() : typed.current.text + event.key.toLowerCase(), at: now };
      const match = options.findIndex((option) => option.label.toLowerCase().startsWith(typed.current.text));
      if (match >= 0) setActive(match);
    }
  };

  return (
    <div className="fr-select" ref={root} data-open={open || undefined}>
      <button
        type="button"
        className="fr-select-btn"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        <span className="fr-select-value" style={current?.style}>{current?.label ?? String(value)}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <ul className="fr-select-list" role="listbox" id={`${id}-list`} aria-label={label}>
          {options.map((option, index) => (
            <li
              key={String(option.value)}
              id={`${id}-${index}`}
              role="option"
              aria-selected={option.value === value}
              data-active={index === active || undefined}
              onMouseEnter={() => setActive(index)}
              onMouseDown={(event) => { event.preventDefault(); choose(index); }}
            >
              <span style={option.style}>{option.label}</span>
              {option.hint && <small>{option.hint}</small>}
              {option.value === value && <Check size={13} aria-hidden />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Ajuste numérico com − / valor / +, limitado por `min`/`max`; ↑/↓ também ajustam. */
export function Stepper({ label, value, min, max, step = 1, format, onChange }: { label: string; value: number; min: number; max: number; step?: number; format?: (value: number) => string; onChange: (value: number) => void }) {
  const clamp = (next: number) => Math.min(max, Math.max(min, Math.round(next * 100) / 100));
  const set = (next: number) => { const safe = clamp(next); if (safe !== value) onChange(safe); };
  return (
    <div
      className="fr-stepper"
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format ? format(value) : String(value)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowRight') { event.preventDefault(); set(value + step); }
        if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') { event.preventDefault(); set(value - step); }
      }}
    >
      <button type="button" tabIndex={-1} aria-label={`Diminuir ${label.toLowerCase()}`} disabled={value <= min} onClick={() => set(value - step)}><Minus size={14} aria-hidden /></button>
      <output>{format ? format(value) : value}</output>
      <button type="button" tabIndex={-1} aria-label={`Aumentar ${label.toLowerCase()}`} disabled={value >= max} onClick={() => set(value + step)}><Plus size={14} aria-hidden /></button>
    </div>
  );
}

/** Escolha exclusiva entre poucas opções (radiogroup). */
export function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div className="fr-seg" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={String(option.value)} type="button" role="radio" aria-checked={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  );
}

/** Interruptor com rótulo e descrição. */
export function Toggle({ label, description, checked, onChange, disabled }: { label: string; description?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="fr-toggle" disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="fr-toggle-copy"><strong>{label}</strong>{description && <small>{description}</small>}</span>
      <span className="fr-toggle-track" aria-hidden><span /></span>
    </button>
  );
}

/** Linha "rótulo à esquerda, controle à direita" usada nos blocos de configuração. */
export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="fr-row">
      <div className="fr-row-copy"><span>{label}</span>{hint && <small>{hint}</small>}</div>
      <div className="fr-row-control">{children}</div>
    </div>
  );
}
