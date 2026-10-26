export type DesktopOs = 'macos' | 'windows' | 'linux' | 'unknown';

export function detectDesktopOs(): DesktopOs {
  const source = `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (source.includes('mac')) return 'macos';
  if (source.includes('win')) return 'windows';
  if (source.includes('linux') || source.includes('x11')) return 'linux';
  return 'unknown';
}

export const desktopOs = detectDesktopOs();
export const isMac = desktopOs === 'macos';
/** Modificador principal dos atalhos: ⌘ no macOS, Ctrl nos demais. */
export const modKey = isMac ? '⌘' : 'Ctrl';

export function formatShortcut(...keys: string[]): string {
  return keys.map((key) => (key === 'Mod' ? modKey : key)).join(isMac ? ' ' : '+');
}

export function isModKey(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return isMac ? event.metaKey : event.ctrlKey;
}
