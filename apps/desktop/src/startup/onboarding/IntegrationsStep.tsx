import { useContext, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { CactosAuthContext } from '../../components/AuthGate';
import { runtimeErrorMessage } from '../../lib/runtime';
import type { TaskHubConnection, TaskHubProviderInfo } from '../../lib/taskhub-client';
import { INTEGRATION_REGISTRY } from '../shared/provider-registry';
import { ProviderIcon } from '../shared/ProviderIcon';
import { Segmented } from '../shared/controls';
import { SETUP_PROVIDERS, loadTaskHub, providerState, type ProviderState } from '../setup-service';
import { useStartupStore } from '../startup-store';

const STATE_LABEL: Record<ProviderState, { label: string; tone: 'ok' | 'warn' | 'muted' }> = {
  connected: { label: 'Conectado', tone: 'ok' },
  available: { label: 'Disponível', tone: 'warn' },
  'needs-auth': { label: 'Requer login', tone: 'warn' },
  unsupported: { label: 'Indisponível neste ambiente', tone: 'muted' },
};

type Intent = 'wanted' | 'skipped';

/**
 * Integrações do Task Hub. O estado vem da API real; este assistente não conecta serviços de terceiros por conta própria:
 * oferece apenas "configurar depois" (lembrete na Home) ou "não usar". Todas são opcionais.
 */
export function IntegrationsStep() {
  const session = useContext(CactosAuthContext) !== null;
  const choices = useStartupStore((state) => state.onboarding.choices);
  const updateChoices = useStartupStore((state) => state.updateChoices);
  const [hub, setHub] = useState<{ providers: TaskHubProviderInfo[]; connections: TaskHubConnection[] } | null>(null);
  const [loading, setLoading] = useState(session);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (session) {
      loadTaskHub(true)
        .then((value) => !cancelled && setHub(value))
        .catch((caught) => !cancelled && setError(runtimeErrorMessage(caught, 'Não foi possível consultar o Task Hub.')))
        .finally(() => !cancelled && setLoading(false));
    }
    return () => { cancelled = true; };
  }, [session]);

  const setIntent = (id: string, intent: Intent) => updateChoices({ integrations: { ...choices.integrations, [id]: intent } });
  const providers = INTEGRATION_REGISTRY.filter((meta) => SETUP_PROVIDERS.some((item) => item.id === meta.id) && meta.id !== 'github');

  return (
    <section className="fr-surface" aria-label="Integrações">
      <h2 className="fr-h2">Task Hub e serviços</h2>
      {!session && <p className="fr-muted">Conectar serviços externos depende da sua conta Cactos; sem sessão eles aparecem como “Requer login”.</p>}
      {loading && <p className="fr-muted"><Loader2 size={13} className="fr-spin" aria-hidden /> Consultando o Task Hub…</p>}
      {error && <p role="alert" className="fr-error">{error}</p>}
      <ul className="fr-cards" aria-label="Integrações do Task Hub">
        {providers.map((meta) => {
          const state = providerState(meta.id, session, hub?.providers ?? null, hub?.connections ?? null);
          const view = STATE_LABEL[state];
          const intent = choices.integrations[meta.id];
          return (
            <li key={meta.id} className="fr-card-item" data-state={state}>
              <div className="fr-card-head"><ProviderIcon kind="integration" id={meta.id} size={36} /><div className="fr-card-name"><strong>{meta.name}</strong><small>{meta.description}</small></div></div>
              <span className="fr-badge" data-tone={view.tone}>{view.label}</span>
              <small className="fr-muted">Permissões: {meta.scopes}</small>
              {state === 'connected' ? <span className="fr-muted">Gerencie em Configurações → Integrações.</span> : state === 'unsupported' ? null : (
                <Segmented<Intent> label={`Preferência para ${meta.name}`} value={intent ?? 'skipped'} options={[{ value: 'wanted', label: 'Configurar depois' }, { value: 'skipped', label: 'Não usar' }]} onChange={(value) => setIntent(meta.id, value)} />
              )}
            </li>
          );
        })}
      </ul>
      <p className="fr-muted">MCP Hub e servidores MCP são configurados em Configurações. Nenhuma credencial é pedida aqui e nada é marcado como conectado sem autorização validada.</p>
    </section>
  );
}
