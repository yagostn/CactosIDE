import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { initializeRuntime, isTauriRuntime, runtimeErrorMessage } from '../lib/runtime';
import { desktopOs } from '../lib/platform';
import { bootMark } from './boot-log';
import { StartupSplash } from './StartupSplash';

export const RUNTIME_TIMEOUT_MS = 15_000;

type Status = { kind: 'booting' } | { kind: 'ready' } | { kind: 'failed'; message: string; details: string };

/** Rejeita se a operação não responder: a splash nunca fica presa indefinidamente. */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => { window.clearTimeout(timer); resolve(value); },
      (error: unknown) => { window.clearTimeout(timer); reject(error); },
    );
  });
}

/** Diagnóstico sem segredos: versão do app, SO e a mensagem de erro já tratada. */
export function buildDiagnostics(message: string): string {
  return [`Cactos IDE ${typeof __CACTOS_BUILD__ !== 'undefined' && __CACTOS_BUILD__ ? 'build' : 'dev'}`, `Sistema: ${desktopOs}`, `Tauri: ${isTauriRuntime ? 'sim' : 'não'}`, `Erro: ${message}`].join('\n');
}

/**
 * Primeira camada da aplicação: inicializa o runtime (uma vez, compartilhado com o App) e só então
 * libera a interface. Erro e timeout viram uma tela recuperável em vez de janela em branco.
 */
export function StartupGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>({ kind: isTauriRuntime ? 'booting' : 'ready' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    bootMark('react-mounted');
    if (!isTauriRuntime) return;
    let cancelled = false;
    setStatus({ kind: 'booting' });
    withTimeout(initializeRuntime(), RUNTIME_TIMEOUT_MS, 'O ambiente local não respondeu a tempo.')
      .then(() => {
        if (cancelled) return;
        bootMark('runtime-ready');
        setStatus({ kind: 'ready' });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        bootMark('runtime-failed');
        const message = runtimeErrorMessage(error, 'Não foi possível iniciar o ambiente local.');
        setStatus({ kind: 'failed', message, details: buildDiagnostics(message) });
      });
    return () => { cancelled = true; };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  if (status.kind === 'booting') return <StartupSplash label="Inicializando ambiente…" />;
  if (status.kind === 'failed') return <StartupSplash label="" error={{ message: status.message, details: status.details }} onRetry={retry} />;
  return <div className="cx-boot-reveal cx-startup-root">{children}</div>;
}
