import type { ReactNode } from 'react';
import { PanelRight } from 'lucide-react';
import { formatShortcut } from '../../lib/platform';
import { LAYOUT_LIMITS, useLayoutStore } from '../../stores/layout-store';
import { IconButton } from '../shared/IconButton';
import { BrandCluster } from './BrandCluster';
import { ResizeHandle } from './ResizeHandle';
import { TitlebarSegment } from './TitlebarSegment';

type AppShellProps = {
  sidebar: ReactNode;
  centerTitlebar: ReactNode;
  center: ReactNode;
  rightTitlebar: ReactNode;
  right: ReactNode;
  footer?: ReactNode;
};

/**
 * Moldura da janela: três colunas (sidebar, centro, painel direito) e, em cada uma, um segmento
 * de titlebar alinhado ao respectivo painel. Larguras e colapso persistem no layout-store.
 */
export function AppShell({ sidebar, centerTitlebar, center, rightTitlebar, right, footer }: AppShellProps) {
  const { sidebarWidth, sidebarCollapsed, rightWidth, rightOpen, setSidebarWidth, toggleSidebar, setRightWidth, toggleRight } = useLayoutStore();
  return (
    <div className="cx-shell">
      <div className="cx-shell-row">
        {!sidebarCollapsed && (
          <>
            <aside className="cx-col cx-col--sidebar" style={{ flexBasis: sidebarWidth }} aria-label="Barra lateral">
              <TitlebarSegment region="sidebar" reserveTrafficLights>
                <BrandCluster collapsed={false} onToggle={toggleSidebar} />
              </TitlebarSegment>
              <div className="cx-col-body">{sidebar}</div>
            </aside>
            <ResizeHandle label="Redimensionar barra lateral" value={sidebarWidth} min={LAYOUT_LIMITS.sidebar.min} max={LAYOUT_LIMITS.sidebar.max} onChange={setSidebarWidth} onReset={() => setSidebarWidth(LAYOUT_LIMITS.sidebar.fallback)} />
          </>
        )}
        <main className="cx-col cx-col--center" aria-label="Área de trabalho">
          <TitlebarSegment region="center" reserveTrafficLights={sidebarCollapsed}>
            {sidebarCollapsed && <BrandCluster collapsed onToggle={toggleSidebar} />}
            {centerTitlebar}
            {!rightOpen && (
              <IconButton label="Mostrar painel direito" shortcut={formatShortcut('Mod', 'Alt', 'B')} aria-expanded={false} onClick={toggleRight}>
                <PanelRight size={16} aria-hidden />
              </IconButton>
            )}
          </TitlebarSegment>
          <div className="cx-col-body">{center}</div>
        </main>
        {rightOpen && (
          <>
            <ResizeHandle label="Redimensionar painel direito" direction={-1} value={rightWidth} min={LAYOUT_LIMITS.right.min} max={LAYOUT_LIMITS.right.max} onChange={setRightWidth} onReset={() => setRightWidth(LAYOUT_LIMITS.right.fallback)} />
            <aside className="cx-col cx-col--right" style={{ flexBasis: rightWidth }} aria-label="Painel direito">
              <TitlebarSegment region="right">
                {rightTitlebar}
                <IconButton label="Ocultar painel direito" shortcut={formatShortcut('Mod', 'Alt', 'B')} aria-expanded onClick={toggleRight}>
                  <PanelRight size={16} aria-hidden />
                </IconButton>
              </TitlebarSegment>
              <div className="cx-col-body">{right}</div>
            </aside>
          </>
        )}
      </div>
      {footer}
    </div>
  );
}
