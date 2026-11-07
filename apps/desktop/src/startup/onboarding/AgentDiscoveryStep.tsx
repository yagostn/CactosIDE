import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { checkAgentAuth, runtimeErrorMessage, type AgentAuthState } from '../../lib/runtime';
import { openAppLink } from '../../lib/app-links';
import { AGENT_REGISTRY, agentMeta } from '../shared/provider-registry';
import { ProviderIcon } from '../shared/ProviderIcon';
import { LOCAL_ENVIRONMENT_KEY, addManualAgent, detectAgentsProgressively, setAgentEnabled, type AgentProbe, type AgentView } from '../setup-service';
import { addCustomAgent, hostSettings, isEnabled, readAgentSettings, updateHost, useAgentSettings, writeAgentSettings } from '../../lib/agent-settings';
import { AgentLoginTerminal } from './AgentLoginTerminal';
import { CustomAgentDialog } from '../../components/settings/CustomAgentDialog';

type Timing = { firstMs: number | null; totalMs: number };

/** CLIs cujo login pode ser consultado com o comando oficial de status (lista fechada no backend). */
export const AUTH_CHECKABLE = new Set(['claude', 'codex', 'cursor-agent', 'kiro-cli']);
const FEATURED = ['claude', 'codex', 'gemini', 'copilot'];
const FEATURED_AGENTS = FEATURED.map((id) => AGENT_REGISTRY.find((agent) => agent.id === id)!);

export type AgentReadiness = 'not-installed' | 'detection-error' | 'installed' | 'auth-required' | 'auth-unverifiable' | 'ready';

/**
 * Estado honesto: executável encontrado ≠ autenticado ≠ pronto. "Pronto" só depois que o comando oficial de status
 * confirmou o login; sem confirmação o estado continua "instalado"; nunca se mostra "conectado" só por existir o CLI.
 */
export function agentReadiness(agent: AgentView, auth?: AgentAuthState): AgentReadiness {
  if (agent.compatibility === 'detection-error') return 'detection-error';
  if (!agent.detected) return 'not-installed';
  if (auth === 'authenticated') return 'ready';
  if (auth === 'not-confirmed') return 'auth-required';
  if (!AUTH_CHECKABLE.has(agent.id) || auth === 'unsupported') return 'auth-unverifiable';
  return 'installed';
}

const READINESS: Record<AgentReadiness, { label: string; tone: 'ok' | 'warn' | 'muted' | 'danger' }> = {
  'not-installed': { label: 'Não instalado', tone: 'muted' },
  'detection-error': { label: 'Erro de detecção', tone: 'danger' },
  installed: { label: 'Instalado', tone: 'warn' },
  'auth-required': { label: 'Autenticação necessária', tone: 'warn' },
  'auth-unverifiable': { label: 'Instalado · login não verificável', tone: 'muted' },
  ready: { label: 'Pronto para usar', tone: 'ok' },
};
export const readinessLabel = (state: AgentReadiness): string => READINESS[state].label;

export function AgentDiscoveryStep() {
  const host = hostSettings(useAgentSettings(), LOCAL_ENVIRONMENT_KEY);
  const [agents, setAgents] = useState<Record<string, AgentView>>({});
  const [auth, setAuth] = useState<Record<string, AgentAuthState | 'checking'>>({});
  const [pending, setPending] = useState<Set<string>>(new Set(AGENT_REGISTRY.map((agent) => agent.id)));
  const [timing, setTiming] = useState<Timing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState<{ id: string; path: string } | null>(null);
  const [login, setLogin] = useState<{ id: string; name: string } | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const scan = useCallback(async (refresh: boolean) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setError(null);
    setTiming(null);
    setAgents({});
    setAuth({});
    setPending(new Set(AGENT_REGISTRY.map((agent) => agent.id)));
    const result = await detectAgentsProgressively(
      AGENT_REGISTRY.map((agent) => agent.id),
      ({ agent }: AgentProbe) => {
        setAgents((previous) => ({ ...previous, [agent.id]: { ...agent, name: agentMeta(agent.id)?.name ?? agent.name } }));
        setPending((previous) => { const next = new Set(previous); next.delete(agent.id); return next; });
        if (agent.detected && AUTH_CHECKABLE.has(agent.id)) {
          setAuth((previous) => ({ ...previous, [agent.id]: 'checking' }));
          void checkAgentAuth(agent.id).then((state) => {
            if (!current.signal.aborted) setAuth((previous) => ({ ...previous, [agent.id]: state }));
          }).catch(() => {
            if (!current.signal.aborted) setAuth((previous) => ({ ...previous, [agent.id]: 'unsupported' }));
          });
        }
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

  const verify = async (id: string) => {
    setAuth((previous) => ({ ...previous, [id]: 'checking' }));
    try {
      const state = await checkAgentAuth(id);
      setAuth((previous) => ({ ...previous, [id]: state }));
    } catch (caught) {
      setAuth((previous) => { const next = { ...previous }; delete next[id]; return next; });
      setError(runtimeErrorMessage(caught, 'Não foi possível verificar o login.'));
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
  const otherDetected = AGENT_REGISTRY.filter((meta) => !FEATURED.includes(meta.id) && agents[meta.id]?.detected);
  const renderAgent = (meta: (typeof AGENT_REGISTRY)[number]) => {
    const agent = agents[meta.id];
    if (!agent) {
      return (
        <li key={meta.id} className="fr-card-item" aria-busy="true">
          <div className="fr-card-head"><ProviderIcon kind="agent" id={meta.id} size={36} /><div className="fr-card-name"><strong>{meta.name}</strong><small>{meta.vendor}</small></div></div>
          <span className="fr-badge" data-tone="muted"><Loader2 size={11} className="fr-spin" aria-hidden /> Detectando…</span>
        </li>
      );
    }
    const checking = auth[meta.id] === 'checking';
    const state = agentReadiness(agent, checking ? undefined : (auth[meta.id] as AgentAuthState | undefined));
    const view = READINESS[state];
    const enabled = isEnabled(host, meta.id);
    return (
      <li key={meta.id} className="fr-card-item" data-state={state}>
        <div className="fr-card-head">
          <ProviderIcon kind="agent" id={meta.id} size={36} />
          <div className="fr-card-name"><strong>{meta.name}</strong><small>{meta.vendor}{agent.version ? ` · ${agent.version}` : ''}</small></div>
        </div>
        <span className="fr-badge" data-tone={view.tone}>{state === 'ready' && <Check size={11} aria-hidden />} {view.label}</span>
        {agent.detected ? (
          <>
            <code className="fr-path" title={agent.path ?? undefined}>{agent.path ?? 'caminho informado manualmente'}</code>
            <div className="fr-card-actions">
              <button type="button" className="fr-btn fr-btn--primary" disabled={busy === meta.id} onClick={() => void toggle(meta.id, !enabled)}>{enabled ? 'Desativar' : 'Ativar'}</button>
              {auth[meta.id] !== 'authenticated' && FEATURED.includes(meta.id) && <button type="button" className="fr-btn fr-btn--ghost" onClick={() => setLogin({ id: meta.id, name: meta.name })}>Conectar conta</button>}
              {AUTH_CHECKABLE.has(meta.id) && <button type="button" className="fr-btn fr-btn--ghost" disabled={checking} onClick={() => void verify(meta.id)}>{checking ? <Loader2 size={13} className="fr-spin" aria-hidden /> : <ShieldCheck size={13} aria-hidden />} {checking ? 'Verificando…' : 'Verificar login'}</button>}
              <span className="fr-muted">{enabled ? 'Ativado na IDE' : 'Desativado'}</span>
            </div>
          </>
        ) : (
          <div className="fr-card-actions">
            {meta.docs && <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void openAppLink(meta.docs!)}><ExternalLink size={13} aria-hidden /> Instalar · instruções oficiais</button>}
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
  };
  return (
    <>
      <div className="fr-toolbar">
        <span className="fr-muted" aria-live="polite">
          {scanning ? `Procurando… ${AGENT_REGISTRY.length - pending.size} de ${AGENT_REGISTRY.length}` : `${found} de ${AGENT_REGISTRY.length} encontrados${timing ? ` · ${timing.totalMs} ms` : ''}`}
        </span>
        <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void scan(true)} disabled={scanning}>{scanning ? <Loader2 size={13} className="fr-spin" aria-hidden /> : <RefreshCw size={13} aria-hidden />} Detectar novamente</button>
      </div>
      {error && <p role="alert" className="fr-error">{error}</p>}
      <h3>Principais agentes</h3>
      <ul className="fr-cards" aria-label="Principais agentes de IA">{FEATURED_AGENTS.map(renderAgent)}</ul>
      {otherDetected.length > 0 && <><h3>Outros agentes detectados</h3><ul className="fr-cards" aria-label="Outros agentes detectados">{otherDetected.map(renderAgent)}</ul></>}
      <button type="button" className="fr-btn fr-btn--ghost" onClick={() => setCustomOpen(true)}>Adicionar agente personalizado</button>
      <p className="fr-muted">A autenticação do Gemini e do Copilot não tem consulta de status confiável nesta versão; o login é feito pelo CLI oficial. Você pode continuar sem ativar nenhum agente.</p>
      {login && <AgentLoginTerminal id={login.id} name={login.name} onDone={() => void verify(login.id)} onClose={() => setLogin(null)} />}
      <CustomAgentDialog open={customOpen} hostId="local" sshConnections={[]} initial={null} onCancel={() => setCustomOpen(false)} onSave={(agent) => {
        writeAgentSettings(updateHost(readAgentSettings(), 'local', (current) => addCustomAgent(current, agent)));
        setCustomOpen(false);
      }} />
    </>
  );
}
