export type OperatingSystem = 'macOS' | 'Windows' | 'Linux';

export function detectOS(): OperatingSystem {
  if (typeof window === 'undefined') return 'macOS';

  const nav = window.navigator as {
    userAgentData?: { platform?: string };
    platform?: string;
    userAgent?: string;
  };

  // 1. Modern User-Agent Client Hints (Chromium, Brave, Chrome, Edge)
  const platformData = (nav?.userAgentData?.platform || '').toLowerCase();
  if (platformData.includes('win')) return 'Windows';
  if (platformData.includes('mac')) return 'macOS';
  if (platformData.includes('linux')) return 'Linux';

  // 2. Legacy navigator.platform (Safari, Firefox, old browsers)
  const plat = (nav?.platform || '').toLowerCase();
  if (plat.includes('win')) return 'Windows';
  if (plat.includes('mac') || plat.includes('iphone') || plat.includes('ipad')) return 'macOS';
  if (plat.includes('linux') || plat.includes('x11')) return 'Linux';

  // 3. UserAgent fallback string
  const ua = (nav?.userAgent || '').toLowerCase();
  if (ua.includes('win')) return 'Windows';
  if (ua.includes('mac') || ua.includes('darwin')) return 'macOS';
  if (ua.includes('linux') || ua.includes('x11')) return 'Linux';

  return 'macOS';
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
