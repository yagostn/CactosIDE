import type { ReactNode } from 'react';
import { isMac } from '../../lib/platform';

type TitlebarSegmentProps = {
  region: 'sidebar' | 'center' | 'right';
  children?: ReactNode;
  /** Reserva a área dos controles nativos do macOS (traffic lights). */
  reserveTrafficLights?: boolean;
  className?: string;
};

/**
 * Faixa superior de um painel. Os três segmentos (sidebar, centro, direita) ficam
 * alinhados aos painéis e funcionam como região de arraste da janela: apenas os
 * elementos com data-tauri-drag-region iniciam o arraste; botões continuam clicáveis.
 */
export function TitlebarSegment({ region, children, reserveTrafficLights = false, className = '' }: TitlebarSegmentProps) {
  return (
    <div
      data-tauri-drag-region
      data-region={region}
      className={`cx-titlebar cx-titlebar--${region} ${className}`.trim()}
    >
      {isMac && reserveTrafficLights && (
        <div data-tauri-drag-region className="cx-traffic-safe-area" aria-hidden />
      )}
      {children}
    </div>
  );
}
