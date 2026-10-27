import { Eraser, RotateCcw, Square } from 'lucide-react';
import type { TerminalRecord } from '../../lib/runtime';
import type { TerminalStatusTone } from '../../lib/terminal-status';
import type { ReactNode } from 'react';
import { IconButton } from '../shared/IconButton';

const RECORD_LABEL: Record<string, string> = { running: 'em execução', exited: 'encerrado', terminated: 'interrompido', interrupted: 'interrompido ao fechar' };

type TerminalToolbarProps = {
  variant: 'tab' | 'panel';
  status: string;
  tone: TerminalStatusTone;
  shell: string;
  cwd?: string;
  error: string;
  live: boolean;
  canRestart: boolean;
  records: TerminalRecord[];
  onRestart: () => void;
  onTerminate: () => void;
  onClear: () => void;
  /** Controles extras (voz e imagens) à esquerda dos botões padrão. */
  actions?: ReactNode;
};

/** Cabeçalho mínimo do terminal: estado, shell/cwd e somente os controles essenciais. */
export function TerminalToolbar({ variant, status, tone, shell, cwd, error, live, canRestart, records, onRestart, onTerminate, onClear, actions }: TerminalToolbarProps) {
  const compact = variant === 'tab';
  return (
    <header className={`terminal-toolbar cx-terminal-toolbar ${compact ? 'is-compact' : ''}`}>
      <span className={`status-dot ${tone}`} role="img" aria-label={status} />
      <span className="cx-terminal-status" title={status}>{live && shell ? shell : status}</span>
      {compact && live && cwd && <span className="cx-terminal-cwd cx-mono" title={cwd}>{cwd}</span>}
      <span className="status-spacer" />
      {error && <span className="terminal-error" role="alert" title={error}>{error}</span>}
      {live && actions}
      {live && (
        <IconButton label="Limpar tela" size="sm" onClick={onClear}>
          <Eraser size={13} aria-hidden />
        </IconButton>
      )}
      {canRestart && (
        <button className="cx-button cx-button--sm" type="button" onClick={onRestart}>
          <RotateCcw size={12} aria-hidden /> {compact ? 'Reiniciar' : 'Reconectar'}
        </button>
      )}
      {live && (
        <IconButton label="Encerrar sessão" size="sm" onClick={onTerminate}>
          <Square size={12} aria-hidden />
        </IconButton>
      )}
      {!compact && (
        <details className="terminal-history">
          <summary>Histórico · {records.length}</summary>
          <div className="terminal-history-list">
            {records.slice(0, 6).map((record) => (
              <div className="terminal-history-item" key={record.id}>
                <span>{record.shell}</span>
                <span className={`terminal-record-status ${record.status}`}>{RECORD_LABEL[record.status] ?? record.status}{record.exitCode !== null ? ` · código ${record.exitCode}` : ''}</span>
              </div>
            ))}
            {records.length === 0 && <span className="muted-text">Nenhuma sessão persistida.</span>}
          </div>
        </details>
      )}
    </header>
  );
}
