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

export async function openAppLink(url: string): Promise<void> {
  if (isTauriRuntime) await openExternal(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}
