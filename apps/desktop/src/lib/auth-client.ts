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

export type DesktopOAuthCallback = { code?: string | null; state: string; error?: string | null };

/** Mensagens em português para os motivos que a API devolve no retorno do login social. */
export const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  cancelled: 'Você cancelou o login. Nada foi alterado na sua conta.',
  account_exists:
    'Já existe uma conta Cactos com este e-mail. Entre pelo método que você já usa (e-mail e senha ou outro provedor) e vincule este provedor nas configurações da conta.',
  email_unverified: 'O provedor não confirmou o seu e-mail. Verifique o e-mail no provedor e tente de novo.',
  account_blocked: 'Esta conta está bloqueada. Fale com o suporte.',
  identity_in_use: 'Esta conta do provedor já está vinculada a outra conta Cactos.',
  invalid_state: 'A tentativa de login expirou ou já foi usada. Inicie o login novamente.',
  provider_error: 'O provedor não conseguiu concluir a autorização. Tente novamente em instantes.',
  oauth_failed: 'Não foi possível validar o login com o provedor. Tente novamente.',
  oauth_not_configured: 'Este provedor de login ainda não está disponível neste ambiente.',
  rate_limited: 'Muitas tentativas de login. Aguarde um instante e tente novamente.',
};
export const oauthErrorMessage = (reason: string | null | undefined): string =>
  OAUTH_ERROR_MESSAGES[reason ?? ''] ?? 'Não foi possível concluir o login. Tente novamente.';

/** Verificador PKCE do desktop (43 caracteres base64url) e o desafio SHA-256 correspondente. */
export async function createDesktopPkce(): Promise<{ verifier: string; challenge: string }> {
  const random = crypto.getRandomValues(new Uint8Array(32));
  const toBase64Url = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const verifier = toBase64Url(random);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: toBase64Url(digest) };
}

export async function exchangeDesktopOAuthCallback<T>(
  expectedState: string,
  callback: Promise<DesktopOAuthCallback>,
  exchange: (code: string) => Promise<T>,
): Promise<T> {
  const { code, state, error } = await callback;
  if (!desktopOAuthStateMatches(expectedState, state)) {
    throw new Error('O callback OAuth não corresponde à solicitação iniciada pela Cactos IDE.');
  }
  if (error) throw new Error(oauthErrorMessage(error));
  if (!code) throw new Error('O callback OAuth não trouxe o código de autorização.');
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
    let resolveCallback: (value: DesktopOAuthCallback) => void = () => undefined;
    let rejectCallback: (reason?: unknown) => void = () => undefined;
    const callback = new Promise<DesktopOAuthCallback>((resolve, reject) => {
      resolveCallback = resolve;
      rejectCallback = reject;
    });
    stopListening = await listen<DesktopOAuthCallback>(
      'cactos-oauth-callback',
      (event) => resolveCallback(event.payload),
    );
    timeout = setTimeout(
      () => rejectCallback(new Error('Tempo esgotado para concluir o login no navegador.')),
      10 * 60_000,
    );
    // PKCE do desktop: só esta instância conhece o verificador e consegue trocar o código de retorno por sessão.
    const pkce = await createDesktopPkce();
    const { authorizationUrl } = await request<{ authorizationUrl: string }>(
      '/api/auth/oauth/desktop/start',
      { method: 'POST', body: JSON.stringify({ provider, redirectUri, codeChallenge: pkce.challenge }) },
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
        body: JSON.stringify({ code, codeVerifier: pkce.verifier }),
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
