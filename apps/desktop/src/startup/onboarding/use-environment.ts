import { useCallback, useEffect, useState } from 'react';
import { scanEnvironment, type EnvironmentSummary } from '../setup-service';

export const ENVIRONMENT_TIMEOUT_MS = 10_000;

export type EnvironmentState =
  | { status: 'loading' }
  | { status: 'ready'; env: EnvironmentSummary }
  | { status: 'error'; message: string };

/**
 * Leitura (somente leitura) do ambiente local com prazo: se o backend não responde, o estado vira "erro" com nova
 * tentativa em vez de ficar eternamente em "Verificando…".
 */
export function useEnvironment(scan: () => Promise<EnvironmentSummary> = scanEnvironment): { state: EnvironmentState; retry: () => void } {
  const [state, setState] = useState<EnvironmentState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    const timer = window.setTimeout(() => {
      if (!cancelled) setState({ status: 'error', message: 'O ambiente local não respondeu a tempo.' });
    }, ENVIRONMENT_TIMEOUT_MS);
    scan().then(
      (env) => { if (!cancelled) { window.clearTimeout(timer); setState({ status: 'ready', env }); } },
      (caught: unknown) => { if (!cancelled) { window.clearTimeout(timer); setState({ status: 'error', message: caught instanceof Error ? caught.message : 'Não foi possível ler o ambiente.' }); } },
    );
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [scan, attempt]);

  return { state, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}
