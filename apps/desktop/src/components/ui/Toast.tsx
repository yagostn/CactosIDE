import { useEffect, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'error';
const ICONS = { info: Info, success: CheckCircle2, error: CircleAlert };

type ToastProps = { tone?: ToastTone; children: ReactNode; onClose: () => void; durationMs?: number };

/** Aviso temporário: erros usam role=alert e ficam até serem fechados; demais somem sozinhos. */
export function Toast({ tone = 'info', children, onClose, durationMs = 6000 }: ToastProps) {
  useEffect(() => {
    if (tone === 'error' || durationMs <= 0) return;
    const timer = window.setTimeout(onClose, durationMs);
    return () => window.clearTimeout(timer);
  }, [tone, durationMs, onClose]);
  const Icon = ICONS[tone];
  return (
    <div className="ds-toast" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={15} aria-hidden />
      <span>{children}</span>
      <button type="button" aria-label="Fechar aviso" onClick={onClose}><X size={13} aria-hidden /></button>
    </div>
  );
}
