import { useContext, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { CactosAuthContext } from '../../components/AuthGate';
import { runtimeErrorMessage } from '../../lib/runtime';
import type { TaskHubConnection, TaskHubProviderInfo } from '../../lib/taskhub-client';
import { SETUP_PROVIDERS, loadTaskHub, providerState, readSshHosts, type ProviderState } from '../setup-service';
import { useStartupStore } from '../startup-store';
import type { SshConnection } from '@cactos-ide/shared-types';

const STATE_LABEL: Record<ProviderState, string> = {
  connected: 'Conectado',
  available: 'Disponível',
  'needs-auth': 'Precisa de autorização',
  unsupported: 'Não suportado neste build',
};

/** Só conectores realmente implementados. Sem sessão Cactos o estado real é "precisa de autorização". */
export function IntegrationsStep() {
  const session = useContext(CactosAuthContext) !== null;
  const choices = useStartupStore((state) => state.onboarding.choices);
  const updateChoices = useStartupStore((state) => state.updateChoices);
  const [hub, setHub] = useState<{ providers: TaskHubProviderInfo[]; connections: TaskHubConnection[] } | null>(null);
  const [hosts, setHosts] = useState<SshConnection[]>([]);
  const [loading, setLoading] = useState(session);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    readSshHosts().then((value) => !cancelled && setHosts(value)).catch(() => undefined);
    if (session) {
      loadTaskHub(true)
        .then((value) => !cancelled && setHub(value))
        .catch((caught) => !cancelled && setError(runtimeErrorMessage(caught, 'Não foi possível consultar o Task Hub.')))
        .finally(() => !cancelled && setLoading(false));
    }
    return () => { cancelled = true; };
  }, [session]);

  const setIntent = (id: string, intent: 'wanted' | 'skipped' | null) => {
    const next = { ...choices.integrations };
    if (intent) next[id] = intent; else delete next[id];
    updateChoices({ integrations: next });
  };

  return (
    <>
      {!session && <p className="fr-muted">Conectar contas externas depende da sua conta Cactos. Marque o que deseja e finalizamos após o login, pedindo sua confirmação.</p>}
      {loading && <p className="fr-muted"><Loader2 size={13} className="fr-spin" aria-hidden /> Consultando o Task Hub…</p>}
      {error && <p role="alert" className="fr-error">{error}</p>}
      <ul className="fr-providers" aria-label="Integrações do Task Hub">
        {SETUP_PROVIDERS.map(({ id, label }) => {
          const state = providerState(id, session, hub?.providers ?? null, hub?.connections ?? null);
          const intent = choices.integrations[id];
          return (
            <li key={id} className="fr-provider">
              <strong>{label}</strong>
              <span className="fr-badge" data-tone={state === 'connected' ? 'ok' : state === 'unsupported' ? 'muted' : 'warn'}>{STATE_LABEL[state]}</span>
              <span className="fr-spacer" />
              {state === 'connected' ? <span className="fr-muted">Gerencie em Configurações.</span> : state === 'unsupported' ? null : (
                <div className="fr-segmented" role="group" aria-label={`Intenção para ${label}`}>
                  <button type="button" aria-pressed={intent === 'wanted'} onClick={() => setIntent(id, intent === 'wanted' ? null : 'wanted')}>Conectar depois do login</button>
                  <button type="button" aria-pressed={intent === 'skipped'} onClick={() => setIntent(id, intent === 'skipped' ? null : 'skipped')}>Pular</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="fr-panel">
        <h2>Host padrão</h2>
        <div className="fr-segmented fr-segmented--wrap" role="radiogroup" aria-label="Host padrão">
          <button type="button" role="radio" aria-checked={choices.host === 'local'} onClick={() => updateChoices({ host: 'local' })}>Este computador</button>
          {hosts.map((host) => <button key={host.id} type="button" role="radio" aria-checked={choices.host === host.id} onClick={() => updateChoices({ host: host.id })}>{host.name} · SSH</button>)}
        </div>
        <small className="fr-muted">Escolher um host SSH não abre nenhuma conexão. Ela só acontece quando você abrir um terminal ou projeto remoto.</small>
      </div>
    </>
  );
}
