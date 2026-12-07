import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { machineResourceSnapshot, runtimeErrorMessage, type MachineResourceSnapshot } from '../../lib/runtime';
import { IconButton } from '../shared/IconButton';
import { EmptyState } from '../shared/EmptyState';
import { PaneHeader } from './PaneHeader';

const formatBytes = (bytes: number) => {
  if (bytes < 1024 ** 3) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
};

const loadTone = (percent: number) => (percent >= 90 ? 'danger' : percent >= 75 ? 'warn' : undefined);

function Metric({ label, value, caption, meter, percent, kind }: { label: string; value: string; caption: string; meter: string; percent: number; kind: 'app' | 'system' }) {
  const width = Math.min(100, percent);
  return (
    <div className="cx-resource-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      <div className="cx-resource-meter" role="meter" aria-label={meter} aria-valuemin={0} aria-valuemax={100} aria-valuenow={width}><i data-kind={kind} data-tone={loadTone(width)} style={{ width: `${width}%` }} /></div>
      <small>{caption}</small>
    </div>
  );
}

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

  const peakMemory = Math.max(1, ...(snapshot?.processes.map((process) => process.memoryBytes) ?? []));
  const percentText = (value: number) => `${value.toFixed(0)}%`;

  return (
    <section className="cx-resources" aria-label="Recursos da máquina">
      <header className="cx-proc-header">
        <PaneHeader
          icon={<Activity size={16} />}
          title="Uso da máquina"
          subtitle="Atualização automática a cada 5 s"
          actions={<IconButton label="Atualizar recursos" size="sm" onClick={() => void refresh()} loading={loading}><RefreshCw size={14} aria-hidden /></IconButton>}
        />
      </header>

      <div className="cx-pane-body">
        {error && <p role="alert" className="cx-form-error cx-pad">{error}</p>}
        {!snapshot ? (
          <EmptyState icon={<Activity size={18} />} title={error ? 'Recursos indisponíveis' : 'Lendo recursos da máquina…'} description={error ?? 'Consultando CPU, memória e processos locais.'} />
        ) : (
          <>
            <div className="cx-resource-overview">
              <section className="cx-resource-summary" aria-label="Consumo da Cactos IDE">
                <div className="cx-resource-summary-heading"><strong>Cactos IDE</strong><span>Este aplicativo</span></div>
                <div className="cx-resource-summary-grid">
                  <Metric kind="app" label="CPU" meter="CPU usada pela Cactos IDE" percent={snapshot.appCpuPercent} value={percentText(snapshot.appCpuPercent)} caption="do processador" />
                  <Metric kind="app" label="Memória" meter="Memória usada pela Cactos IDE" percent={appMemoryPercent} value={formatBytes(snapshot.appMemoryBytes)} caption={`${appMemoryPercent.toFixed(1)}% da RAM`} />
                </div>
              </section>
              <section className="cx-resource-summary" aria-label="Uso geral do computador">
                <div className="cx-resource-summary-heading"><strong>Computador</strong><span>Uso total</span></div>
                <div className="cx-resource-summary-grid">
                  <Metric kind="system" label="CPU" meter="Uso geral da CPU" percent={snapshot.cpuPercent} value={percentText(snapshot.cpuPercent)} caption={`${percentText(Math.max(0, 100 - snapshot.cpuPercent))} livre`} />
                  <Metric kind="system" label="Memória" meter="Uso geral da memória" percent={usedPercent} value={formatBytes(snapshot.memoryUsedBytes)} caption={`de ${formatBytes(snapshot.memoryTotalBytes)} · ${formatBytes(Math.max(0, snapshot.memoryTotalBytes - snapshot.memoryUsedBytes))} livres`} />
                </div>
              </section>
            </div>

            <div className="cx-resource-section-title"><strong>Processos</strong><span>Maior consumo no momento</span></div>
            <div className="cx-resource-table-head"><span>Nome</span><span>CPU</span><span>Memória</span></div>
            <div className="cx-resource-processes">
              {snapshot.processes.map((process) => (
                <div className="cx-resource-process" key={process.pid} title={`${process.name} · PID ${process.pid}`}>
                  <span className="cx-resource-process-name"><span>{process.name || 'Processo sem nome'}</span><small>PID {process.pid}</small></span>
                  <span>{percentText(process.cpuPercent)}</span>
                  <span>{formatBytes(process.memoryBytes)}</span>
                  <i className="cx-resource-share" aria-hidden style={{ width: `${(process.memoryBytes / peakMemory) * 100}%` }} />
                </div>
              ))}
              {snapshot.processes.length === 0 && <p className="cx-muted cx-pad">Nenhum processo disponível.</p>}
            </div>
            <p className="cx-hint cx-pad">Valores medidos no computador que executa a Cactos IDE. A barra de cada linha compara a memória com o maior processo da lista.</p>
          </>
        )}
      </div>
    </section>
  );
}
