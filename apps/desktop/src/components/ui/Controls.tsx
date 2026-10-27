import type { ReactNode } from 'react';

type SwitchProps = { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean };
/** Interruptor acessível (role=switch). */
export function Switch({ checked, onChange, label, disabled }: SwitchProps) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="ds-switch" onClick={() => onChange(!checked)}><span /></button>;
}

export function Checkbox({ checked, onChange, children, disabled }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return <label className="ds-checkbox"><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /><span>{children}</span></label>;
}

type SegmentedProps<T extends string> = { value: T; onChange: (value: T) => void; options: Array<{ id: T; label: ReactNode; title?: string; disabled?: boolean }>; label: string; wide?: boolean };
/** Escolha exclusiva (radiogroup) com setas. */
export function SegmentedControl<T extends string>({ value, onChange, options, label, wide }: SegmentedProps<T>) {
  return (
    <div className={`cx-segmented${wide ? ' cx-segmented--wide' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.id} type="button" role="radio" aria-checked={value === option.id} data-active={value === option.id || undefined} title={option.title} disabled={option.disabled} onClick={() => onChange(option.id)}>{option.label}</button>
      ))}
    </div>
  );
}

type BadgeProps = { tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'accent'; children: ReactNode; title?: string };
export function Badge({ tone = 'neutral', children, title }: BadgeProps) {
  return <span className="ds-badge" data-tone={tone} title={title}>{children}</span>;
}

export function ShortcutHint({ keys }: { keys: string }) {
  return <kbd className="ds-kbd">{keys}</kbd>;
}

export function Skeleton({ width = '100%', height = 12, label = 'Carregando' }: { width?: number | string; height?: number; label?: string }) {
  return <span className="ds-skeleton" role="status" aria-label={label} style={{ width, height }} />;
}

type PanelHeaderProps = { title: string; icon?: ReactNode; actions?: ReactNode; subtitle?: string };
/** Cabeçalho de painel: título 12 px/600, ações à direita, altura fixa. */
export function PanelHeader({ title, icon, actions, subtitle }: PanelHeaderProps) {
  return (
    <header className="ds-panel-header">
      {icon}
      <div className="ds-panel-title"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</div>
      <span className="ds-spacer" />
      {actions}
    </header>
  );
}
