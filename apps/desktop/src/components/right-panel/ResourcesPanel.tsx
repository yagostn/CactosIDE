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
  const appMemoryPercent = snapshot && snapshot.memoryTotalBytes > 0
    ? Math.min(100, snapshot.appMemoryBytes / snapshot.memoryTotalBytes * 100)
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
            <section className="cx-resource-stat cx-resource-summary" aria-label="Consumo da Cactos IDE">
              <div className="cx-resource-summary-heading"><strong>Cactos IDE</strong><span>Este aplicativo</span></div>
              <div className="cx-resource-summary-grid">
                <div className="cx-resource-metric">
                  <div><span>CPU</span><strong>{snapshot.appCpuPercent.toFixed(0)}%</strong></div>
                  <div className="cx-resource-meter" role="meter" aria-label="CPU usada pela Cactos IDE" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, snapshot.appCpuPercent)}><i data-kind="app" style={{ width: `${Math.min(100, snapshot.appCpuPercent)}%` }} /></div>
                </div>
                <div className="cx-resource-metric">
                  <div><span>Memória</span><strong>{formatBytes(snapshot.appMemoryBytes)}</strong></div>
                  <div className="cx-resource-meter" role="meter" aria-label="Memória usada pela Cactos IDE" aria-valuemin={0} aria-valuemax={100} aria-valuenow={appMemoryPercent}><i data-kind="app" style={{ width: `${appMemoryPercent}%` }} /></div>
                </div>
              </div>
            </section>
            <section className="cx-resource-stat cx-resource-summary" aria-label="Uso geral do computador">
              <div className="cx-resource-summary-heading"><strong>Computador</strong><span>Uso total</span></div>
              <div className="cx-resource-summary-grid">
                <div className="cx-resource-metric">
                  <div><span>CPU</span><strong>{snapshot.cpuPercent.toFixed(0)}%</strong></div>
                  <div className="cx-resource-meter" role="meter" aria-label="Uso geral da CPU" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, snapshot.cpuPercent)}><i data-kind="system" style={{ width: `${Math.min(100, snapshot.cpuPercent)}%` }} /></div>
                </div>
                <div className="cx-resource-metric">
                  <div><span>Memória</span><strong>{formatBytes(snapshot.memoryUsedBytes)} <small>/ {formatBytes(snapshot.memoryTotalBytes)}</small></strong></div>
                  <div className="cx-resource-meter" role="meter" aria-label="Uso geral da memória" aria-valuemin={0} aria-valuemax={100} aria-valuenow={usedPercent}><i data-kind="system" style={{ width: `${usedPercent}%` }} /></div>
                </div>
              </div>
            </section>
          </div>

          <div className="cx-resource-section-title"><strong>Processos</strong><span>Maior consumo no momento</span></div>
          <div className="cx-resource-table-head"><span>Nome</span><span>CPU</span><span>Memória</span></div>
          <div className="cx-resource-processes">
            {snapshot.processes.map((process) => (
              <div className="cx-resource-process" key={process.pid} title={`${process.name} · PID ${process.pid}`}>
                <span className="cx-resource-process-name"><span>{process.name || 'Processo sem nome'}</span><small>PID {process.pid}</small></span>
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
