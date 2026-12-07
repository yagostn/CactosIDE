import type { ReactNode } from 'react';

/** Cabeçalho comum das abas do painel direito: ícone, título, subtítulo e ações. */
export function PaneHeader({ icon, title, subtitle, actions }: { icon: ReactNode; title: string; subtitle: string; actions?: ReactNode }) {
  return (
    <div className="cx-pane-head">
      <span className="cx-pane-icon" aria-hidden>{icon}</span>
      <div className="cx-pane-title"><h2>{title}</h2><p>{subtitle}</p></div>
      {actions && <div className="cx-pane-actions">{actions}</div>}
    </div>
  );
}
