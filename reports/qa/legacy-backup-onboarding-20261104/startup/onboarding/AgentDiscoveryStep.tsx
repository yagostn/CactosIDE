import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { runtimeErrorMessage } from '../../lib/runtime';
import { openAppLink } from '../../lib/app-links';
import { AGENT_REGISTRY, agentMeta } from '../shared/provider-registry';
import { ProviderIcon } from '../shared/ProviderIcon';
import { LOCAL_ENVIRONMENT_KEY, addManualAgent, detectAgentsProgressively, setAgentEnabled, type AgentProbe, type AgentView } from '../setup-service';

type Timing = { firstMs: number | null; totalMs: number };

/** Estado honesto: executável encontrado ≠ autenticado ≠ funcionando no Canvas. */
export function agentStatus(agent: AgentView): { label: string; tone: 'ok' | 'warn' | 'muted' } {
  if (!agent.detected) return { label: 'Não instalado', tone: 'muted' };
  if (agent.status === 'active') return { label: 'Habilitado', tone: 'ok' };
  return { label: 'Detectado', tone: 'warn' };
}

export function AgentDiscoveryStep() {
  const [agents, setAgents] = useState<Record<string, AgentView>>({});
  const [pending, setPending] = useState<Set<string>>(new Set(AGENT_REGISTRY.map((agent) => agent.id)));
  const [timing, setTiming] = useState<Timing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState<{ id: string; path: string } | null>(null);
  const controller = useRef<AbortController | null>(null);

  const scan = useCallback(async (refresh: boolean) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setError(null);
    setTiming(null);
    setPending(new Set(AGENT_REGISTRY.map((agent) => agent.id)));
    const result = await detectAgentsProgressively(
      AGENT_REGISTRY.map((agent) => agent.id),
      ({ agent }: AgentProbe) => {
        setAgents((previous) => ({ ...previous, [agent.id]: { ...agent, name: agentMeta(agent.id)?.name ?? agent.name } }));
        setPending((previous) => { const next = new Set(previous); next.delete(agent.id); return next; });
      },
      { refresh, signal: current.signal },
    ).catch((caught) => { setError(runtimeErrorMessage(caught, 'Não foi possível detectar os agentes.')); return null; });
    if (current.signal.aborted) return;
    setPending(new Set());
    if (result) setTiming(result);
  }, []);

  useEffect(() => {
    void scan(false);
    return () => controller.current?.abort();
  }, [scan]);

  const toggle = async (id: string, enabled: boolean) => {
    const before = agents[id];
    if (!before) return;
    setAgents((previous) => ({ ...previous, [id]: { ...before, status: enabled ? 'active' : 'ignored' } }));
    setBusy(id);
    try {
      await setAgentEnabled(LOCAL_ENVIRONMENT_KEY, id, enabled);
    } catch (caught) {
      setAgents((previous) => ({ ...previous, [id]: before }));
      setError(runtimeErrorMessage(caught, 'Não foi possível salvar a escolha.'));
    } finally {
      setBusy(null);
    }
  };

  const saveManual = async () => {
    if (!manual) return;
    setBusy(manual.id);
    try {
      await addManualAgent(LOCAL_ENVIRONMENT_KEY, manual.id, manual.path);
      setManual(null);
      await scan(true);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível salvar o caminho.'));
    } finally {
      setBusy(null);
    }
  };

  const scanning = pending.size > 0;
  const found = Object.values(agents).filter((agent) => agent.detected).length;
  return (
    <>
      <div className="fr-toolbar">
        <span className="fr-muted" aria-live="polite">
          {scanning ? `Procurando… ${AGENT_REGISTRY.length - pending.size} de ${AGENT_REGISTRY.length}` : `${found} de ${AGENT_REGISTRY.length} encontrados${timing ? ` · ${timing.totalMs} ms` : ''}`}
        </span>
        <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void scan(true)} disabled={scanning}>{scanning ? <Loader2 size={13} className="fr-spin" aria-hidden /> : <RefreshCw size={13} aria-hidden />} Detectar novamente</button>
      </div>
      {error && <p role="alert" className="fr-error">{error}</p>}
      <ul className="fr-agents" aria-label="Agentes de IA">
        {AGENT_REGISTRY.map((meta) => {
          const agent = agents[meta.id];
          if (!agent) return <li key={meta.id} className="fr-agent" aria-busy="true"><div className="fr-agent-main"><ProviderIcon kind="agent" id={meta.id} /><strong>{meta.name}</strong><span className="fr-badge" data-tone="muted"><Loader2 size={11} className="fr-spin" aria-hidden /> Procurando</span></div></li>;
          const status = agentStatus(agent);
          const enabled = agent.status === 'active';
          return (
            <li key={meta.id} className="fr-agent" data-detected={agent.detected || undefined}>
              <div className="fr-agent-main">
                <ProviderIcon kind="agent" id={meta.id} />
                <div className="fr-agent-name"><strong>{meta.name}</strong><small className="fr-muted">{meta.vendor}</small></div>
                <span className="fr-badge" data-tone={status.tone}>{enabled && <Check size={11} aria-hidden />} {status.label}</span>
                {agent.detected && <span className="fr-badge" data-tone="muted" title="O Cactos não verifica o login de CLIs externas nem as executa nesta etapa.">Autenticação não verificada</span>}
                {agent.detected && agent.compatibility === 'detected-only' && <span className="fr-badge" data-tone="muted" title="Executável encontrado, mas ainda sem adaptador de Canvas nesta versão.">Adaptador não suportado</span>}
                <span className="fr-spacer" />
                <button type="button" role="switch" aria-checked={enabled} aria-label={`Habilitar ${meta.name}`} className="fr-switch" disabled={!agent.detected || busy === meta.id} onClick={() => void toggle(meta.id, !enabled)}><span /></button>
              </div>
              <div className="fr-agent-meta">
                {agent.detected ? <><code title={agent.path ?? undefined}>{agent.path ?? 'caminho informado manualmente'}</code>{agent.version && <span>{agent.version}</span>}</> : <span>Instale a CLI ou informe o caminho do executável.</span>}
              </div>
              {!agent.detected && (
                <div className="fr-agent-actions">
                  {meta.docs && <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void openAppLink(meta.docs!)}><ExternalLink size={13} aria-hidden /> Instruções oficiais</button>}
                  {manual?.id !== meta.id ? <button type="button" className="fr-btn fr-btn--ghost" onClick={() => setManual({ id: meta.id, path: '' })}>Informar caminho</button> : (
                    <form className="fr-inline-form" onSubmit={(event) => { event.preventDefault(); void saveManual(); }}>
                      <input aria-label={`Caminho do executável de ${meta.name}`} placeholder="/usr/local/bin/…" value={manual.path} onChange={(event) => setManual({ id: meta.id, path: event.target.value })} />
                      <button type="submit" className="fr-btn fr-btn--primary" disabled={!manual.path.trim() || busy === meta.id}>Salvar</button>
                      <button type="button" className="fr-btn fr-btn--ghost" onClick={() => setManual(null)}>Cancelar</button>
                    </form>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="fr-muted">Habilitar apenas autoriza o uso pela IDE. Nenhum agente é executado agora e nenhum token é lido ou copiado.</p>
    </>
  );
}
