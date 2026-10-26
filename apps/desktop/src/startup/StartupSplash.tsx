import { useState } from 'react';

type StartupSplashProps = {
  label: string;
  error?: { message: string; details?: string } | null;
  onRetry?: () => void;
};

/**
 * Mesma aparência da splash inline do index.html (classes `cx-boot*` definidas lá), então a troca
 * de HTML estático para React não pisca. Indicador indeterminado: não há progresso mensurável.
 */
export function StartupSplash({ label, error, onRetry }: StartupSplashProps) {
  const [details, setDetails] = useState(false);
  return (
    <div className="cx-boot" role={error ? 'alert' : 'status'} aria-live="polite" aria-label={error ? 'Falha ao iniciar' : 'Carregando a Cactos IDE'} data-tauri-drag-region>
      <div className="cx-boot-drag" data-tauri-drag-region />
      <div className="cx-boot-inner">
        <img className="cx-boot-mark" src="/brand/cactos-mark-green.png" alt="" width={72} height={72} />
        <div className="cx-boot-name">Cactos <small>IDE</small></div>
        {error ? (
          <div className="cx-boot-error">
            <p>{error.message}</p>
            <div className="cx-boot-actions">
              {onRetry && <button type="button" onClick={onRetry}>Tentar novamente</button>}
              {error.details && <button type="button" aria-expanded={details} onClick={() => setDetails((value) => !value)}>Ver detalhes</button>}
            </div>
            {details && error.details && <pre className="cx-boot-details">{error.details}</pre>}
          </div>
        ) : (
          <>
            <div className="cx-boot-bar" aria-hidden="true" />
            <div className="cx-boot-label">{label}</div>
          </>
        )}
      </div>
    </div>
  );
}
