export type OperatingSystem = 'macOS' | 'Windows' | 'Linux';

/** Celular ou tablet: a Cactos é um app de computador, então não há instalador a sugerir. */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile) return true;
  if (/android|iphone|ipad|ipod|mobile/i.test(nav.userAgent || '')) return true;
  // iPadOS se apresenta como "MacIntel", mas tem tela de toque.
  return nav.platform === 'MacIntel' && nav.maxTouchPoints > 1;
}

/**
 * Sistema de computador da pessoa, ou null quando não dá para saber (celular, tablet
 * ou navegador que esconde a plataforma). Nunca chuta: a landing mostra as três opções.
 */
export function detectDesktopOS(): OperatingSystem | null {
  if (typeof window === 'undefined' || isMobileDevice()) return null;

  const nav = window.navigator as {
    userAgentData?: { platform?: string };
    platform?: string;
    userAgent?: string;
  };

  // 1. Client Hints (Chromium, Brave, Chrome, Edge)
  const platformData = (nav?.userAgentData?.platform || '').toLowerCase();
  if (platformData.includes('win')) return 'Windows';
  if (platformData.includes('mac')) return 'macOS';
  if (platformData.includes('linux') || platformData.includes('chrome os')) return 'Linux';

  // 2. navigator.platform (Safari, Firefox)
  const plat = (nav?.platform || '').toLowerCase();
  if (plat.includes('win')) return 'Windows';
  if (plat.includes('mac')) return 'macOS';
  if (plat.includes('linux') || plat.includes('x11')) return 'Linux';

  // 3. User-Agent
  const ua = (nav?.userAgent || '').toLowerCase();
  if (ua.includes('windows')) return 'Windows';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'macOS';
  if (ua.includes('linux') || ua.includes('x11')) return 'Linux';

  return null;
}

/** Versão antiga, que assume macOS quando não reconhece. Prefira `detectDesktopOS`. */
export function detectOS(): OperatingSystem {
  return detectDesktopOS() ?? 'macOS';
}

/** Retorna null quando o navegador não expõe arquitetura confiável. */
export async function detectArchitecture(): Promise<'arm64' | 'x64' | null> {
  if (typeof window === 'undefined') return null;
  const nav = window.navigator as Navigator & {
    userAgentData?: { getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }> };
  };
  try {
    const hints = await nav.userAgentData?.getHighEntropyValues?.(['architecture', 'bitness']);
    if (!hints) return null;
    if (/^(arm|arm64|aarch64)$/i.test(hints.architecture ?? '')) return 'arm64';
    if (/^(x86|x86_64|amd64)$/i.test(hints.architecture ?? '') && hints.bitness === '64') return 'x64';
  } catch { /* API indisponível ou bloqueada pelo navegador */ }
  return null;
}
