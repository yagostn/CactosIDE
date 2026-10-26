import { useEffect, useState } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { runtimeErrorMessage } from '../../lib/runtime';
import { bindLabel, type PortGroup } from '../../lib/ports';
import { terminateHostProcess, type TerminateOutcome } from '../../lib/workspace-tools';
import { Modal } from '../shared/Modal';

type Props = {
  group: PortGroup | null;
  /** Projeto/worktree identificado a partir do diretório do processo, quando há. */
  projectName: string | null;
  hostLabel: string;
  intent: 'process' | 'port';
  onClose: () => void;
  /** Chamado após qualquer tentativa para atualizar a lista e confirmar se a porta foi liberada. */
  onDone: () => void;
};

type Phase = 'confirm' | 'terminated' | 'still-running';

/**
 * Confirmação explícita para encerrar um processo: mostra processo, PID, host, portas e impacto,
 * tenta primeiro o encerramento gracioso (SIGTERM) e só escala para SIGKILL com nova confirmação.
 */
export function KillProcessDialog({ group, projectName, hostLabel, intent, onClose, onDone }: Props) {
  const [phase, setPhase] = useState<Phase>('confirm');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<TerminateOutcome | null>(null);
  const first = group?.ports[0] ?? null;

  useEffect(() => {
    setPhase('confirm');
    setAck(false);
    setError(null);
    setOutcome(null);
  }, [group?.pid]);

  const needsAck = !projectName;
  const run = async (force: boolean) => {
    if (!first) return;
    setBusy(true);
    setError(null);
    try {
      const result = await terminateHostProcess(first.pid, first.signature, force);
      setOutcome(result);
      setPhase(result.stillRunning ? 'still-running' : 'terminated');
      setAck(false);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível encerrar o processo.'));
    } finally {
      setBusy(false);
      onDone();
    }
  };

  return (
    <Modal open={group !== null} onOpenChange={(open) => !open && !busy && onClose()} title={intent === 'port' ? 'Encerrar porta' : 'Parar processo'} width={560}>
      {group && first && (
        <div className="cx-form">
          {intent === 'port' && <p className="cx-hint">Encerrar uma porta significa terminar o processo que a ocupa; a porta fica livre depois que ele sair.</p>}
          <dl className="cx-kv">
            <dt>Processo</dt><dd>{group.processName}</dd>
            <dt>PID</dt><dd className="cx-mono">{group.pid}</dd>
            <dt>Host</dt><dd>{hostLabel}</dd>
            <dt>Portas</dt><dd className="cx-mono">{[...new Set(group.ports.map((port) => `${port.port} (${bindLabel(port.address)})`))].join(', ')}</dd>
            <dt>Projeto</dt><dd>{projectName ?? 'Não identificado'}</dd>
            <dt>Comando</dt><dd className="cx-mono cx-wrap">{group.command}</dd>
          </dl>
          {phase === 'confirm' && (
            <>
              <p className="cx-hint" role="note"><ShieldAlert size={13} aria-hidden /> Impacto: o serviço nesta porta ficará indisponível e dados não salvos por ele podem ser perdidos. Primeiro é enviado SIGTERM (encerramento gracioso).</p>
              {needsAck && (
                <label className="cx-check"><input type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} /> Este processo não pertence a um projeto da Cactos IDE e sei o que estou encerrando.</label>
              )}
            </>
          )}
          {phase === 'terminated' && <p role="status" className="cx-git-notice">Processo encerrado ({outcome?.signal}). Atualize a lista para confirmar que a porta foi liberada.</p>}
          {phase === 'still-running' && (
            <>
              <p role="alert" className="cx-form-error">O processo continua em execução após o SIGTERM. Você pode forçar o encerramento (SIGKILL), que não permite ao processo salvar nada.</p>
              <label className="cx-check"><input type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} /> Entendo que SIGKILL encerra imediatamente, sem limpeza.</label>
            </>
          )}
          {error && <p role="alert" className="cx-form-error">{error}</p>}
          <div className="cx-modal-footer">
            <button type="button" className="cx-button" onClick={onClose} disabled={busy}>{phase === 'terminated' ? 'Fechar' : 'Cancelar'}</button>
            {phase === 'confirm' && (
              <button type="button" className="cx-button cx-button--danger" disabled={busy || (needsAck && !ack)} onClick={() => void run(false)}>
                {busy && <Loader2 size={14} className="cx-spin" aria-hidden />} Encerrar (SIGTERM)
              </button>
            )}
            {phase === 'still-running' && (
              <button type="button" className="cx-button cx-button--danger" disabled={busy || !ack} onClick={() => void run(true)}>
                {busy && <Loader2 size={14} className="cx-spin" aria-hidden />} Forçar (SIGKILL)
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
