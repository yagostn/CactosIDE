import { open as openExternal } from '@tauri-apps/plugin-shell';
import { isTauriRuntime } from './runtime';

/** Repositório do projeto (origin do Git). Centralizado para trocar quando houver site/docs próprios. */
const REPOSITORY_URL = 'https://github.com/yagostn/CactosIDE';

export const APP_LINKS = {
  repository: REPOSITORY_URL,
  documentation: `${REPOSITORY_URL}/tree/main/docs`,
  changelog: `${REPOSITORY_URL}/blob/main/CHANGELOG.md`,
  feedback: `${REPOSITORY_URL}/issues/new`,
} as const;

/** Termos e Privacidade só têm link quando a URL pública é configurada no build (VITE_CACTOS_TERMS_URL / VITE_CACTOS_PRIVACY_URL). */
export const LEGAL_LINKS = {
  terms: legalUrl(import.meta.env.VITE_CACTOS_TERMS_URL),
  privacy: legalUrl(import.meta.env.VITE_CACTOS_PRIVACY_URL),
};

export function legalUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

export async function openAppLink(url: string): Promise<void> {
  if (isTauriRuntime) await openExternal(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}
