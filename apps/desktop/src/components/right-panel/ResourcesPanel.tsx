import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { machineResourceSnapshot, runtimeErrorMessage, type MachineResourceSnapshot } from '../../lib/runtime';
import { IconButton } from '../shared/IconButton';
import { EmptyState } from '../shared/EmptyState';

const formatBytes = (bytes: number) => {
  if (bytes < 1024 ** 3) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
};

export function ResourcesPanel({ active }: { active: boolean }) {
  const [snapshot, setSnapshot] = useState<MachineResourceSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setSnapshot(await machineResourceSnapshot());
      setError(null);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível consultar os recursos da máquina.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [active, refresh]);

  const usedPercent = snapshot && snapshot.memoryTotalBytes > 0
    ? Math.min(100, snapshot.memoryUsedBytes / snapshot.memoryTotalBytes * 100)
    : 0;

  return (
    <section className="cx-resources" aria-label="Recursos da máquina">
      <header className="cx-proc-header">
        <div className="cx-proc-title">
          <Activity size={14} aria-hidden />
          <strong>Uso da máquina</strong>
          <span className="cx-spacer" />
          <IconButton label="Atualizar recursos" size="sm" onClick={() => void refresh()} loading={loading}>
            <RefreshCw size={14} aria-hidden />
          </IconButton>
        </div>
      </header>

      {error && <p role="alert" className="cx-form-error cx-pad">{error}</p>}
      {!snapshot ? (
        <EmptyState icon={<Activity size={18} />} title={error ? 'Recursos indisponíveis' : 'Lendo recursos da máquina…'} description={error ?? 'Consultando CPU, memória e processos locais.'} />
      ) : (
        <>
          <div className="cx-resource-overview">
            <div className="cx-resource-stat">
              <span>CPU</span>
              <strong>{snapshot.cpuPercent.toFixed(0)}%</strong>
              <div className="cx-resource-meter" role="meter" aria-label="Uso da CPU" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, snapshot.cpuPercent)}>
                <i style={{ width: `${Math.min(100, snapshot.cpuPercent)}%` }} />
              </div>
            </div>
            <div className="cx-resource-stat">
              <span>Memória</span>
              <strong>{formatBytes(snapshot.memoryUsedBytes)} <small>/ {formatBytes(snapshot.memoryTotalBytes)}</small></strong>
              <div className="cx-resource-meter" role="meter" aria-label="Uso da memória" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usedPercent}>
                <i style={{ width: `${usedPercent}%` }} />
              </div>
            </div>
          </div>

          <div className="cx-resource-table-head"><span>Processos com maior consumo</span><span>CPU</span><span>Memória</span></div>
          <div className="cx-resource-processes">
            {snapshot.processes.map((process) => (
              <div className="cx-resource-process" key={process.pid} title={`${process.name} · PID ${process.pid}`}>
                <span className="cx-resource-process-name">{process.name || 'Processo sem nome'} <small>PID {process.pid}</small></span>
                <span>{process.cpuPercent.toFixed(0)}%</span>
                <span>{formatBytes(process.memoryBytes)}</span>
              </div>
            ))}
            {snapshot.processes.length === 0 && <p className="cx-muted cx-pad">Nenhum processo disponível.</p>}
          </div>
          <p className="cx-hint cx-pad">Atualização a cada 5 s · valores medidos no computador que executa a Cactos IDE.</p>
        </>
      )}
    </section>
  );
}
