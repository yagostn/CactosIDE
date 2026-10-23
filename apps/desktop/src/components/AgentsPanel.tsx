import { useCallback, useEffect, useState } from 'react';
import { Bot, CheckCircle2, CircleOff, RefreshCw } from 'lucide-react';
import { detectAgents, type AgentAdapterInfo } from '../lib/runtime';

export function AgentsPanel() {
  const [agents, setAgents] = useState<AgentAdapterInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setAgents(await detectAgents());
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível detectar os agentes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return <section className="agents-panel">
    <div className="agents-toolbar"><span className="muted-text">Adaptadores locais</span><button className="icon-button" onClick={() => void refresh()} disabled={loading} title="Atualizar detecção" aria-label="Atualizar detecção"><RefreshCw size={14} className={loading ? 'spin' : ''} /></button></div>
    {error && <p className="form-error agents-error">{error}</p>}
    {loading && agents.length === 0 ? <p className="empty-panel">Detectando CLIs instalados…</p> : <div className="agent-list">{agents.map((agent) => <article className="agent-adapter" key={agent.id}>
      <header><span className={`agent-provider-icon ${agent.provider}`}><Bot size={15} /></span><div><strong>{agent.displayName}</strong><span>{agent.executable}{agent.version ? ` · ${agent.version}` : ''}</span></div>{agent.installed ? <CheckCircle2 className="agent-installed" size={15} /> : <CircleOff className="agent-missing" size={15} />}</header>
      <p>{agent.installed ? 'CLI detectado. Sessões headless usarão o protocolo declarado.' : 'CLI não encontrado neste computador.'}</p>
      <footer><span>{agent.protocol}</span><span>{agent.capabilities.length} capacidades</span></footer>
    </article>)}</div>}
  </section>;
}
