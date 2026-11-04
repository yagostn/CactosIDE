import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { sanitizeReleaseNotes, type UpdateCheck, type UpdateProgress } from '../lib/updater';
import type { UpdateSafety } from '../lib/runtime';

type UpdateDialogProps = {
  update: UpdateCheck;
  progress: UpdateProgress | null;
  safety: UpdateSafety | null;
  dirtyFileCount: number;
  error: string | null;
  /** `acknowledged`: o usuário confirmou ciente de que o trabalho em andamento será encerrado. */
  onInstall: (acknowledged: boolean) => void;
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
    verifying: 'Verificando e instalando atualização…',
    ready: 'Atualização pronta para concluir',
    restarting: 'Reiniciando…',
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
  const [closing, setClosing] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const installing = Boolean(
    progress && ['preparing', 'downloading', 'verifying', 'restarting'].includes(progress.phase),
  );
  const readyToRestart = progress?.phase === 'ready';
  const blocked = dirtyFileCount > 0 || (safety !== null && !safety.safe);
  const mustAcknowledge = blocked && !acknowledged;
  const safeNotes = sanitizeReleaseNotes(update.notes);
  const percentage =
    progress?.contentLength && progress.contentLength > 0
      ? Math.min(100, Math.round((progress.downloadedBytes / progress.contentLength) * 100))
      : null;

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  // Fecha com um fade curto (sem animação quando o usuário pede movimento reduzido).
  const dismiss = () => {
    if (installing || closing) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      onLater();
      return;
    }
    setClosing(true);
    closeTimer.current = window.setTimeout(onLater, 200);
  };

  return (
    <div className="cx-upd-stack">
      {detailsOpen && (
        <section className="cx-upd-details" aria-label="Novidades desta versão">
          <header>
            <strong>Novidades</strong>
            <button
              type="button"
              onClick={() => setDetailsOpen(false)}
              aria-label="Fechar novidades"
            >
              <X size={14} />
            </button>
          </header>
          <dl>
            <div>
              <dt>Versão atual</dt>
              <dd>{update.currentVersion ?? 'desconhecida'}</dd>
            </div>
            <div>
              <dt>Nova versão</dt>
              <dd>{update.version ?? 'indisponível'}</dd>
            </div>
            {update.date && (
              <div>
                <dt>Publicada em</dt>
                <dd>{new Date(update.date).toLocaleDateString('pt-BR')}</dd>
              </div>
            )}
          </dl>
          {safeNotes ? (
            <pre className="cx-upd-notes">{safeNotes}</pre>
          ) : (
            <p className="cx-upd-notes-empty">
              A fonte de release não forneceu notas para esta versão.
            </p>
          )}
          <p className="cx-upd-trust">
            <ShieldCheck size={13} /> O pacote só é instalado depois da verificação da assinatura.
          </p>
        </section>
      )}
      <section
        role="region"
        aria-label="Atualização do Cactos IDE"
        aria-live="polite"
        className={closing ? 'cx-upd closing' : 'cx-upd'}
      >
        <header className="cx-upd-head">
          <span className="cx-upd-icon" aria-hidden>
            <ArrowDownToLine size={15} />
          </span>
          <div className="cx-upd-title">
            <strong>{progress ? phaseLabel(progress) : 'Atualização disponível'}</strong>
            <span>Cactos IDE {update.version ?? ''}</span>
          </div>
          {!installing && (
            <button
              type="button"
              onClick={dismiss}
              className="cx-upd-close"
              aria-label="Fechar atualização"
              title="Fechar"
            >
              <X size={14} />
            </button>
          )}
        </header>
        {!progress && !error && (
          <p className="cx-upd-text">Uma nova versão está pronta para instalar.</p>
        )}
        {progress && progress.phase !== 'failed' && !error && (
          <div className="cx-upd-progress">
            {(progress.phase === 'downloading' || progress.phase === 'preparing') && (
              <>
                {percentage !== null ? (
                  <div
                    className="cx-upd-bar"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percentage}
                  >
                    <div style={{ width: `${percentage}%` }} />
                  </div>
                ) : null}
                <span>
                  {percentage !== null
                    ? `${percentage}% · ${formatBytes(progress.downloadedBytes)}`
                    : progress.downloadedBytes > 0
                      ? `${formatBytes(progress.downloadedBytes)} recebidos`
                      : 'Aguardando o servidor…'}
                </span>
              </>
            )}
            {progress.phase === 'ready' && (
              <span>
                Para aplicar, reinicie o Cactos IDE. Ou feche este aviso: a nova versão abre na
                próxima inicialização.
              </span>
            )}
          </div>
        )}
        {error && (
          <div className="cx-upd-error" role="alert">
            <span>Não foi possível concluir a atualização.</span>
            <details>
              <summary>Detalhes técnicos</summary>
              <code>{error}</code>
            </details>
          </div>
        )}
        {blocked && !installing && (
          <div className="cx-upd-warn">
            <span>
              Há trabalho em andamento
              {dirtyFileCount > 0 ? `: ${dirtyFileCount} arquivo(s) não salvos` : ''}
              {safety?.reasons.length ? `; ${safety.reasons.join('; ')}` : ''}. O reinício encerra
              terminais, agentes e sessões SSH.
            </span>
            <label>
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
              />
              <span>Entendo e quero continuar</span>
            </label>
            <button type="button" className="cx-upd-link" onClick={onCheckSafety}>
              Verificar novamente
            </button>
          </div>
        )}
        {!installing && (
          <footer className="cx-upd-foot">
            {!progress && !error && (
              <button
                type="button"
                className="cx-upd-link"
                onClick={() => setDetailsOpen((open) => !open)}
                aria-expanded={detailsOpen}
              >
                Ver novidades
              </button>
            )}
            <span className="cx-upd-spacer" />
            {!readyToRestart && (
              <button type="button" onClick={dismiss} className="cx-upd-btn">
                Depois
              </button>
            )}
            {error ? (
              <button type="button" onClick={onRetry} className="cx-upd-btn primary">
                <RefreshCw size={12} /> Tentar novamente
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onInstall(blocked && acknowledged)}
                disabled={mustAcknowledge}
                className="cx-upd-btn primary"
              >
                {readyToRestart ? 'Reiniciar agora' : 'Atualizar agora'}
              </button>
            )}
          </footer>
        )}
      </section>
    </div>
  );
}
