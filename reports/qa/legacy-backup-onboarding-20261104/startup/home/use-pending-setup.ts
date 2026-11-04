import { useContext, useEffect, useState } from 'react';
import { CactosAuthContext } from '../../components/AuthGate';
import { SETUP_PROVIDERS, loadTaskHub } from '../setup-service';
import { useStartupStore } from '../startup-store';

export const VSCODE_IMPORT_LABEL = 'Importação do VS Code';

/** Rótulos das integrações que o usuário quis conectar no onboarding e ainda não estão conectadas. */
export function usePendingSetup(): string[] {
  const session = useContext(CactosAuthContext) !== null;
  const integrations = useStartupStore((state) => state.onboarding.choices.integrations);
  const vscodeImport = useStartupStore((state) => state.onboarding.choices.vscodeImport);
  const wanted = SETUP_PROVIDERS.filter(({ id }) => integrations[id] === 'wanted');
  const key = wanted.map(({ id }) => id).join(',');
  const [connected, setConnected] = useState<string[] | null>(null);

  useEffect(() => {
    if (!session || !key) {
      setConnected([]);
      return;
    }
    let cancelled = false;
    loadTaskHub(true)
      .then((hub) => !cancelled && setConnected((hub?.connections ?? []).filter((item) => !item.error).map((item) => item.provider)))
      .catch(() => !cancelled && setConnected([]));
    return () => { cancelled = true; };
  }, [session, key]);

  if (connected === null) return vscodeImport ? [VSCODE_IMPORT_LABEL] : [];
  const labels = wanted.filter(({ id }) => !connected.includes(id)).map(({ label }) => label);
  return vscodeImport ? [...labels, VSCODE_IMPORT_LABEL] : labels;
}
