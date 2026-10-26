import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { sanitizeReleaseNotes, type UpdateCheck, type UpdateProgress } from '../lib/updater';
import type { UpdateSafety } from '../lib/runtime';

type UpdateDialogProps = {
  update: UpdateCheck;
  progress: UpdateProgress | null;
  safety: UpdateSafety | null;
  dirtyFileCount: number;
  error: string | null;
  onInstall: () => void;
  onCheckSafety: () => void;
  onLater: () => void;
  onRetry: () => void;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function phaseLabel(progress: UpdateProgress | null): string {
  if (!progress) return 'Pronto para atualizar';
  return {
    preparing: 'Preparando atualização…',
    downloading: 'Baixando atualização…',
    verifying: 'Verificando assinatura…',
    ready: 'Pronto para instalar',
    restarting: 'Reiniciando para concluir…',
    failed: 'Falha na atualização',
  }[progress.phase];
}

export function UpdateDialog({
  update,
  progress,
  safety,
  dirtyFileCount,
  error,
  onInstall,
  onCheckSafety,
  onLater,
  onRetry,
}: UpdateDialogProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const laterButton = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const installing = Boolean(
    progress && ['preparing', 'downloading', 'verifying', 'restarting'].includes(progress.phase),
  );
  const readyToRestart = progress?.phase === 'ready';
  const blocked = dirtyFileCount > 0 || (safety !== null && !safety.safe);
  const safeNotes = sanitizeReleaseNotes(update.notes);
  const percentage =
    progress?.contentLength && progress.contentLength > 0
      ? Math.min(100, Math.round((progress.downloadedBytes / progress.contentLength) * 100))
      : null;
  const onLaterRef = useRef(onLater);
  const installingRef = useRef(installing);

  useEffect(() => {
    onLaterRef.current = onLater;
    installingRef.current = installing;
  }, [installing, onLater]);

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    laterButton.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !installingRef.current) {
        onLaterRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => !element.hasAttribute('hidden'));
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
      role="presentation"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-dialog-title"
        ref={dialogRef}
        tabIndex={-1}
        className="w-[min(560px,calc(100vw-32px))] overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-border bg-surface px-5 py-4">
          <div className="flex items-start gap-3">
            <img
              src="/brand/cactos-wordmark-green.png"
              alt=""
              className="mt-1 h-5 w-auto max-w-[110px] object-contain object-left"
            />
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
                Nova atualização disponível
              </span>
              <h2 id="update-dialog-title" className="mt-1 text-lg font-semibold text-foreground">
                Cactos IDE {update.version ?? '—'}
              </h2>
            </div>
          </div>
          {!installing && (
            <button
              type="button"
              onClick={onLater}
              className="icon-button"
              aria-label="Fechar atualização"
              title="Fechar"
            >
              <X size={16} />
            </button>
          )}
        </header>
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg border border-border bg-background px-3 py-2">
              <span className="block text-[11px] uppercase tracking-wide text-faint">
                Versão atual
              </span>
              <strong>{update.currentVersion ?? 'desconhecida'}</strong>
            </div>
            <div className="rounded-lg border border-primary/35 bg-primary/5 px-3 py-2">
              <span className="block text-[11px] uppercase tracking-wide text-primary">
                Nova versão
              </span>
              <strong>{update.version ?? 'indisponível'}</strong>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck size={14} className="text-primary" /> Pacote aceito somente após
            verificação da assinatura Tauri.
          </div>
          <div className="rounded-lg border border-border bg-background p-3">
            <div className="mb-2 flex items-center justify-between">
              <strong className="text-xs">O que há de novo</strong>
              {update.date && (
                <span className="text-[11px] text-faint">
                  {new Date(update.date).toLocaleDateString('pt-BR')}
                </span>
              )}
            </div>
            {safeNotes ? (
              <>
                <p
                  className={`whitespace-pre-wrap text-xs leading-5 text-muted-foreground ${detailsOpen ? '' : 'line-clamp-5'}`}
                >
                  {safeNotes}
                </p>
                <button
                  type="button"
                  onClick={() => setDetailsOpen((current) => !current)}
                  className="mt-2 text-[11px] text-primary hover:underline"
                >
                  {detailsOpen ? 'Ocultar detalhes' : 'Ver detalhes'}
                </button>
              </>
            ) : (
              <p className="text-xs text-faint">
                A fonte de release não forneceu notas para esta versão.
              </p>
            )}
          </div>
          {blocked && !installing && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
              <strong>Salve e finalize o trabalho antes de reiniciar.</strong>
              <p className="mt-1 text-amber-100/80">
                {dirtyFileCount > 0
                  ? `${dirtyFileCount} arquivo(s) têm alterações não salvas. `
                  : ''}
                {safety?.reasons.join('. ')}. Terminais PTY e sessões SSH não podem ser retomados
                automaticamente após o reinício.
              </p>
            </div>
          )}
          {progress && (
            <div
              className="space-y-2 rounded-lg border border-border bg-background p-3"
              aria-live="polite"
            >
              <div className="flex items-center gap-2 text-xs">
                <Download size={14} className="text-primary" />
                <span>{phaseLabel(progress)}</span>
                {percentage !== null && <strong className="ml-auto">{percentage}%</strong>}
              </div>
              {percentage !== null && (
                <div className="h-1.5 overflow-hidden rounded-full bg-surface">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${percentage}%` }}
                  />
                </div>
              )}
              {progress.phase === 'downloading' && percentage === null && (
                <p className="text-[11px] text-faint">
                  {formatBytes(progress.downloadedBytes)} recebidos; a fonte não informou o tamanho
                  total.
                </p>
              )}
            </div>
          )}
          {error && (
            <div
              className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200"
              role="alert"
            >
              {error}
            </div>
          )}
          <footer className="flex flex-wrap items-center justify-end gap-2">
            <button
              ref={laterButton}
              type="button"
              onClick={onLater}
              disabled={installing}
              className="secondary-button"
            >
              Depois
            </button>
            {error && (
              <button
                type="button"
                onClick={onRetry}
                disabled={installing}
                className="secondary-button"
              >
                <RefreshCw size={13} /> Tentar novamente
              </button>
            )}
            {blocked && !installing && (
              <button type="button" onClick={onCheckSafety} className="secondary-button">
                Verificar novamente
              </button>
            )}
            <button
              type="button"
              onClick={onInstall}
              disabled={installing || blocked}
              className="primary-button"
            >
              {installing
                ? phaseLabel(progress)
                : readyToRestart
                  ? 'Reiniciar para concluir'
                  : 'Atualizar agora'}
            </button>
          </footer>
        </div>
      </section>
    </div>
  );
}
