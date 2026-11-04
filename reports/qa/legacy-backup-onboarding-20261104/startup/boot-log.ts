import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../lib/runtime';

type BootStage = 'html-parsed' | 'react-mounted' | 'runtime-ready' | 'runtime-failed' | 'startup-ready';

/** Marco de inicialização para diagnosticar janela em branco. Só nomes fixos; nunca dados do usuário. */
export function bootMark(stage: BootStage): void {
  try {
    performance.mark(`cactos:${stage}`);
    if (!isTauriRuntime) return;
    void invoke('log_frontend_boot', { stage, elapsedMs: Math.round(performance.now()) }).catch(() => undefined);
  } catch {
    // diagnóstico opcional
  }
}
