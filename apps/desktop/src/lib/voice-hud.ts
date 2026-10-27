import { useSyncExternalStore } from 'react';

/** Indicador flutuante "Ouvindo…": qualquer lugar que grave voz (chat, terminal) publica aqui; uma única barra mostra o estado. */
export type HudState = { owner: string; phase: 'starting' | 'recording' | 'transcribing'; level: number; seconds: number; pushToTalk: boolean; onStop: () => void; onCancel: () => void };

let current: HudState | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function publishHud(state: HudState): void {
  current = state;
  emit();
}
/** Só quem publicou pode limpar (outra gravação não é apagada por um componente ocioso). */
export function clearHud(owner: string): void {
  if (current?.owner !== owner) return;
  current = null;
  emit();
}
export const getHud = (): HudState | null => current;
export const useHud = (): HudState | null => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, getHud, getHud);
