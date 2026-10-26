import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { runtimeErrorMessage } from '../../lib/runtime';
import { openAppLink } from '../../lib/app-links';
import { AGENT_DOCS, addManualAgent, scanEnvironment, setAgentEnabled, type AgentView, type EnvironmentSummary } from '../setup-service';

/** Detectado ≠ autenticado ≠ conectado: o Cactos só sabe se o executável existe e qual a versão. */
export function AgentDiscoveryStep() {
  const [env, setEnv] = useState<EnvironmentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState<{ id: string; path: string } | null>(null);

  const scan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setEnv(await scanEnvironment());
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível detectar os agentes.'));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void scan(); }, [scan]);

  const act = async (id: string, run: () => Promise<void>) => {
    setBusy(id);
    setError(null);
    try {
      await run();
      await scan();
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível salvar a escolha.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="fr-toolbar">
        <span className="fr-muted">{loading ? 'Procurando executáveis no seu computador…' : `${env?.agents.filter((agent) => agent.detected).length ?? 0} de ${env?.agents.length ?? 0} encontrados`}</span>
        <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void scan()} disabled={loading}>{loading ? <Loader2 size={13} className="fr-spin" aria-hidden /> : <RefreshCw size={13} aria-hidden />} Detectar novamente</button>
      </div>
      {error && <p role="alert" className="fr-error">{error}</p>}
      <ul className="fr-agents" aria-label="Agentes de IA">
        {env?.agents.map((agent) => (
          <AgentRow key={agent.id} agent={agent} busy={busy === agent.id} manual={manual?.id === agent.id ? manual.path : null}
            onToggle={(enabled) => void act(agent.id, () => setAgentEnabled(env.environmentKey, agent.id, enabled))}
            onManual={(path) => setManual(path === null ? null : { id: agent.id, path })}
            onSaveManual={() => manual && void act(agent.id, async () => { await addManualAgent(env.environmentKey, agent.id, manual.path); setManual(null); })} />
        ))}
        {!loading && env && env.agents.length === 0 && <li className="fr-muted">Nenhum adapter de agente disponível nesta versão.</li>}
      </ul>
      <p className="fr-muted">Habilitar apenas autoriza o uso pela IDE. Nenhum agente é executado agora e nenhum token é lido ou copiado.</p>
    </>
  );
}

function AgentRow({ agent, busy, manual, onToggle, onManual, onSaveManual }: { agent: AgentView; busy: boolean; manual: string | null; onToggle: (enabled: boolean) => void; onManual: (path: string | null) => void; onSaveManual: () => void }) {
  const enabled = agent.status === 'active';
  return (
    <li className="fr-agent" data-detected={agent.detected || undefined}>
      <div className="fr-agent-main">
        <strong>{agent.name}</strong>
        <span className="fr-badge" data-tone={agent.detected ? 'ok' : 'muted'}>{agent.detected ? 'Detectado' : 'Não encontrado'}</span>
        {agent.detected && <span className="fr-badge" data-tone="muted" title="O Cactos não verifica login de CLIs externas">Autenticação não verificada</span>}
        <span className="fr-spacer" />
        <button type="button" role="switch" aria-checked={enabled} aria-label={`Habilitar ${agent.name}`} className="fr-switch" disabled={!agent.detected || busy} onClick={() => onToggle(!enabled)}><span /></button>
      </div>
      <div className="fr-agent-meta">
        {agent.detected ? <><code>{agent.path ?? 'caminho informado manualmente'}</code>{agent.version && <span>{agent.version}</span>}<span>Local · {agent.compatibility}</span></> : <span>Instale a CLI ou informe o caminho do executável.</span>}
      </div>
      {!agent.detected && (
        <div className="fr-agent-actions">
          {AGENT_DOCS[agent.id] && <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void openAppLink(AGENT_DOCS[agent.id])}><ExternalLink size={13} aria-hidden /> Instruções oficiais</button>}
          {manual === null ? <button type="button" className="fr-btn fr-btn--ghost" onClick={() => onManual('')}>Informar caminho</button> : (
            <form className="fr-inline-form" onSubmit={(event) => { event.preventDefault(); onSaveManual(); }}>
              <input aria-label={`Caminho do executável de ${agent.name}`} placeholder="/usr/local/bin/…" value={manual} onChange={(event) => onManual(event.target.value)} />
              <button type="submit" className="fr-btn fr-btn--primary" disabled={!manual.trim() || busy}>Salvar</button>
              <button type="button" className="fr-btn fr-btn--ghost" onClick={() => onManual(null)}>Cancelar</button>
            </form>
          )}
        </div>
      )}
    </li>
  );
}
