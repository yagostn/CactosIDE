import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { open as openExternal } from '@tauri-apps/plugin-shell';
import { isTelemetryConsentEnabled } from './preferences-storage';
import { getPlatformInfo, isTauriRuntime } from './runtime';

export type CactosUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  emailVerified: boolean;
  /** Foto da conta, quando o provedor/API a fornecer (https). */
  avatarUrl?: string | null;
};
export type CactosTelemetryEvent = 'app.first_open' | 'onboarding.completed' | 'usage.active';

export function requiresCactosAuth(isBuild: boolean, setting: string | undefined): boolean {
  return isBuild || setting === 'true';
}

export function desktopOAuthStateMatches(
  expectedState: string | null,
  callbackState: string,
): boolean {
  return Boolean(expectedState && callbackState && expectedState === callbackState);
}

export async function exchangeDesktopOAuthCallback<T>(
  expectedState: string,
  callback: Promise<{ code: string; state: string }>,
  exchange: (code: string) => Promise<T>,
): Promise<T> {
  const { code, state } = await callback;
  if (!code || !desktopOAuthStateMatches(expectedState, state)) {
    throw new Error('O callback OAuth não corresponde à solicitação iniciada pela Cactos IDE.');
  }
  return exchange(code);
}

export const cactosApiUrl = (import.meta.env.VITE_CACTOS_API_URL ?? '').replace(/\/$/, '');
export const cactosAuthRequired = requiresCactosAuth(
  typeof __CACTOS_BUILD__ !== 'undefined' && __CACTOS_BUILD__,
  import.meta.env.VITE_REQUIRE_CACTOS_AUTH,
);
export const cactosAuthConfigured = Boolean(cactosApiUrl);
let desktopSessionToken: string | null = null;
let desktopSessionRestore: Promise<void> | null = null;
let desktopSessionLoaded = false;
let desktopSessionPersistence: 'unknown' | 'available' | 'unavailable' = 'unknown';

async function restoreDesktopSession(): Promise<void> {
  if (!isTauriRuntime || desktopSessionToken || desktopSessionLoaded || desktopSessionRestore) {
    await desktopSessionRestore;
    return;
  }
  desktopSessionRestore = (async () => {
    try {
      desktopSessionToken = await invoke<string | null>('load_cactos_session_token');
      desktopSessionPersistence = 'available';
    } catch {
      desktopSessionPersistence = 'unavailable';
    } finally {
      desktopSessionLoaded = true;
    }
  })();
  await desktopSessionRestore;
  desktopSessionRestore = null;
}

async function rememberDesktopSession(token: string): Promise<void> {
  desktopSessionToken = token;
  desktopSessionLoaded = true;
  if (!isTauriRuntime) return;
  try {
    await invoke('store_cactos_session_token', { token });
    desktopSessionPersistence = 'available';
  } catch {
    desktopSessionPersistence = 'unavailable';
  }
}

export function cactosSessionPersistenceWarning(): string | null {
  return desktopSessionPersistence === 'unavailable'
    ? 'Cofre seguro indisponível: esta sessão ficará apenas na memória e será encerrada ao fechar a IDE.'
    : null;
}

export function cactosSessionHeaders(): Record<string, string> {
  return desktopSessionToken
    ? { authorization: `Bearer ${desktopSessionToken}`, 'x-cactos-client': 'desktop' }
    : {};
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!cactosAuthConfigured) throw new Error('VITE_CACTOS_API_URL não está configurada.');
  await restoreDesktopSession();
  const response = await fetch(`${cactosApiUrl}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      ...cactosSessionHeaders(),
      ...(options.headers ?? {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(body.message ?? 'Não foi possível comunicar com a conta Cactos.');
  return body as T;
}

export async function currentCactosUser(): Promise<CactosUser | null> {
  return (await request<{ user: CactosUser | null }>('/api/auth/me')).user;
}
export async function heartbeatCactos(): Promise<void> {
  await request('/api/auth/heartbeat', { method: 'POST', body: '{}' });
}

export async function recordCactosEvent(
  eventType: CactosTelemetryEvent,
  metadata: Record<string, string | number | boolean> = {},
): Promise<boolean> {
  if (!cactosAuthConfigured || !isTelemetryConsentEnabled()) return false;
  let version = '';
  try {
    version = await getVersion();
  } catch {
    version = '';
  }
  const { os: platform, architecture } = await getPlatformInfo();
  try {
    await request('/api/events', {
      method: 'POST',
      body: JSON.stringify({
        eventType,
        platform,
        version,
        source: 'desktop',
        metadata: { os: platform, arch: architecture, ...metadata },
      }),
    });
    return true;
  } catch {
    return false;
  }
}
export async function loginCactos(email: string, password: string): Promise<CactosUser> {
  const result = await request<{ user: CactosUser; sessionToken?: string }>('/api/auth/login', {
    method: 'POST',
    headers: { 'x-cactos-client': 'desktop' },
    body: JSON.stringify({ email, password }),
  });
  if (result.sessionToken) await rememberDesktopSession(result.sessionToken);
  return result.user;
}
export async function registerCactos(
  name: string,
  email: string,
  password: string,
  termsAccepted: boolean,
  privacyAccepted: boolean,
): Promise<string> {
  const versions = await request<{ termsVersion: string; privacyVersion: string }>(
    '/api/legal/versions',
  );
  return (
    await request<{ message: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name,
        email,
        password,
        termsAccepted,
        privacyAccepted,
        termsVersion: versions.termsVersion,
        privacyVersion: versions.privacyVersion,
      }),
    })
  ).message;
}
export async function resendVerificationCactos(email: string): Promise<string> {
  return (
    await request<{ message: string }>('/api/auth/verification/resend', {
      method: 'POST',
      body: JSON.stringify({ email }),
    })
  ).message;
}
export async function requestPasswordResetCactos(email: string): Promise<string> {
  return (
    await request<{ message: string }>('/api/auth/password-reset/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    })
  ).message;
}
export async function startDesktopOAuth(provider: 'google' | 'github'): Promise<CactosUser> {
  if (!cactosAuthConfigured) throw new Error('VITE_CACTOS_API_URL não está configurada.');
  if (!isTauriRuntime) throw new Error('OAuth desktop exige a janela Tauri.');
  const redirectUri = await invoke<string>('start_oauth_callback');
  let stopListening: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    let resolveCallback: (value: { code: string; state: string }) => void = () => undefined;
    let rejectCallback: (reason?: unknown) => void = () => undefined;
    const callback = new Promise<{ code: string; state: string }>((resolve, reject) => {
      resolveCallback = resolve;
      rejectCallback = reject;
    });
    stopListening = await listen<{ code: string; state: string }>(
      'cactos-oauth-callback',
      (event) => resolveCallback(event.payload),
    );
    timeout = setTimeout(
      () => rejectCallback(new Error('Tempo esgotado para concluir o login no navegador.')),
      10 * 60_000,
    );
    const { authorizationUrl } = await request<{ authorizationUrl: string }>(
      '/api/auth/oauth/desktop/start',
      { method: 'POST', body: JSON.stringify({ provider, redirectUri }) },
    );
    let expectedState: string | null;
    try {
      expectedState = new URL(authorizationUrl).searchParams.get('state');
    } catch {
      expectedState = null;
    }
    if (!expectedState) {
      throw new Error('O provedor retornou uma solicitação OAuth inválida.');
    }
    await openExternal(authorizationUrl);
    const result = await exchangeDesktopOAuthCallback(expectedState, callback, (code) =>
      request<{ user: CactosUser; sessionToken: string }>('/api/auth/oauth/desktop/exchange', {
        method: 'POST',
        body: JSON.stringify({ code }),
      }),
    );
    await rememberDesktopSession(result.sessionToken);
    return result.user;
  } finally {
    if (timeout) clearTimeout(timeout);
    stopListening?.();
  }
}

export async function logoutCactos(): Promise<void> {
  try {
    await request('/api/auth/logout', { method: 'POST', body: '{}' });
  } finally {
    desktopSessionToken = null;
    desktopSessionRestore = null;
    desktopSessionLoaded = true;
    if (isTauriRuntime) {
      try {
        await invoke('delete_cactos_session_token');
        desktopSessionPersistence = 'available';
      } catch {
        desktopSessionPersistence = 'unavailable';
      }
    }
  }
}
