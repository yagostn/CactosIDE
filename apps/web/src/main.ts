import './styles.css';
import './landing.css';
import { initLandingMotion } from './landing-motion';
import { renderDocsRoute } from './docs/docs';
import { branchNodes, cactusSvg, featureIcon, TOUR } from './landing-cactus';
import { detectDesktopOS, detectArchitecture, isMobileDevice } from '@/lib/detect-os';
import { fetchPublishedDownloads, type PublishedDownload } from '@/lib/github-macos-downloads';

type User = { id: string; name: string; email: string; role: string; emailVerified: boolean };
type Artifact = {
  platform: string;
  arch: string;
  kind: string | null;
  sha256: string;
  size: number | null;
};
type PublicRelease = {
  channel: 'beta' | 'production';
  version: string;
  publishedAt: string;
  notes: string;
  artifacts: Array<Artifact & { url: string; version: string }>;
};
type DownloadIntent = {
  platform: 'macos' | 'windows' | 'linux';
  arch: 'arm64' | 'x64';
  version: string;
  kind?: string;
  /** Somente releases parciais publicadas no repositório oficial, fora do manifesto da API. */
  directUrl?: string;
};
const DOWNLOAD_INTENT_KEY = 'cactos.pending-download';
let selectedReleaseChannel: 'beta' | 'production' = 'production';
let publicRelease: PublicRelease | null = null;
let publicReleaseStatus: 'loading' | 'ready' | 'unavailable' = 'loading';
let detectedArchitecture: 'arm64' | 'x64' | null = null;
let publishedDownloads: PublishedDownload[] = [];
let pendingDownload = readPendingDownload();
let authContext: 'default' | 'download' = pendingDownload ? 'download' : 'default';
let downloadInProgress = false;
/** Desliga as animações da landing antes de trocar o conteúdo de `root`. */
let disposeLandingMotion: (() => void) | null = null;

// Em produção, a landing usa o proxy /api da própria origem (Vercel). Assim,
// cookies HttpOnly continuam sendo first-party mesmo com a API hospedada no Heroku.
// A variável explícita permanece útil para desenvolvimento e ambientes isolados.
const apiBase = (
  import.meta.env.VITE_CACTOS_API_URL ?? (import.meta.env.PROD ? window.location.origin : '')
).replace(/\/$/, '');
const configuredWhatsAppUrl = readWhatsAppUrl(import.meta.env.VITE_CACTOS_WHATSAPP_URL ?? '');
const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Container da landing não encontrado.');
const root = app;

const state: {
  user: User | null;
  message: string;
  error: string;
  adminOtp: string;
  adminFilters: { periodDays: string; platform: string; version: string };
  adminUserQuery: string;
  accountMethods: AccountMethods | null;
} = {
  user: null,
  message: '',
  error: '',
  adminOtp: '',
  adminFilters: { periodDays: '30', platform: '', version: '' },
  adminUserQuery: '',
  accountMethods: null,
};
let sessionHeartbeatTimer: number | null = null;
let accountMethodsLoading = false;

type AccountMethods = {
  passwordSet: boolean;
  methods: number;
  identities: Array<{
    provider: 'google' | 'github';
    login: string | null;
    email: string | null;
    name: string | null;
  }>;
};

/** Motivos devolvidos pela API no retorno do login social (`?oauth=error&reason=...`). */
const OAUTH_MESSAGES: Record<string, string> = {
  cancelled: 'Você cancelou o login. Nada foi alterado na sua conta.',
  account_exists:
    'Já existe uma conta Cactos com este e-mail. Entre pelo método que você já usa (e-mail e senha ou outro provedor) e vincule este provedor em "Sua conta".',
  email_unverified:
    'O provedor não confirmou o seu e-mail. Verifique o e-mail no provedor e tente de novo.',
  account_blocked: 'Esta conta está bloqueada. Fale com o suporte.',
  identity_in_use: 'Esta conta do provedor já está vinculada a outra conta Cactos.',
  provider_already_linked:
    'Sua conta já tem uma conta deste provedor vinculada. Desvincule a atual antes de trocar.',
  session_mismatch: 'A sessão mudou durante o vínculo. Entre novamente e repita a operação.',
  invalid_state: 'A tentativa de login expirou ou já foi usada. Inicie o login novamente.',
  provider_error: 'O provedor não conseguiu concluir a autorização. Tente novamente em instantes.',
  oauth_failed: 'Não foi possível validar o login com o provedor. Tente novamente.',
  oauth_not_configured: 'Este provedor de login ainda não está disponível neste ambiente.',
};
const PROVIDER_LABELS = { google: 'Google', github: 'GitHub' } as const;

function trustedReleaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'github.com' && url.pathname.startsWith('/yagostn/cactos-ide-releases/releases/download/');
  } catch {
    return false;
  }
}

function readPendingDownload(): DownloadIntent | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(DOWNLOAD_INTENT_KEY) ?? 'null') as Partial<DownloadIntent> | null;
    if (!value || !['macos', 'windows', 'linux'].includes(value.platform ?? '') || !['arm64', 'x64'].includes(value.arch ?? '') || typeof value.version !== 'string' || !value.version.trim()) return null;
    if (value.kind !== undefined && (typeof value.kind !== 'string' || !/^[A-Za-z0-9]+$/.test(value.kind))) return null;
    if (value.directUrl && !trustedReleaseUrl(value.directUrl)) return null;
    return value as DownloadIntent;
  } catch {
    return null;
  }
}

function savePendingDownload(intent: DownloadIntent | null) {
  pendingDownload = intent;
  authContext = intent ? 'download' : 'default';
  try {
    if (intent) window.sessionStorage.setItem(DOWNLOAD_INTENT_KEY, JSON.stringify(intent));
    else window.sessionStorage.removeItem(DOWNLOAD_INTENT_KEY);
  } catch {
    // O fluxo continua na aba atual mesmo quando o navegador bloqueia sessionStorage.
  }
}

type AuthMode = 'login' | 'register' | 'recovery';
const GOOGLE_ICON =
  '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.8 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';
const GITHUB_ICON =
  '<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
const AUTH_COPY: Record<
  AuthMode,
  { title: string; sub: string; submit: string; busy: string; divider: string; social: string }
> = {
  login: {
    title: 'Entre na sua conta',
    sub: 'Entre para usar sua conta na Cactos IDE. Os instaladores ficam disponíveis na seção de downloads.',
    submit: 'Entrar',
    busy: 'Entrando…',
    divider: 'ou entre com e-mail',
    social: 'Continuar com',
  },
  register: {
    title: 'Crie sua conta',
    sub: 'Crie uma conta gratuita para usar o mesmo login na landing e no desktop.',
    submit: 'Criar conta',
    busy: 'Criando conta…',
    divider: 'ou crie com e-mail',
    social: 'Criar conta com',
  },
  recovery: {
    title: 'Recupere sua senha',
    sub: 'Informe o e-mail da conta. Se ela existir, enviaremos as instruções.',
    submit: 'Enviar instruções',
    busy: 'Enviando…',
    divider: '',
    social: '',
  },
};

/** Conteúdo do diálogo para visitante (não logado): três modos no mesmo painel, alternados por `applyAuthMode`. */
function authDialogGuestHtml(): string {
  const social = (provider: 'google' | 'github') =>
    `<button class="oauth-button" type="button" data-oauth="${provider}">${provider === 'google' ? GOOGLE_ICON : GITHUB_ICON}<span data-oauth-label="${provider}">Continuar com ${PROVIDER_LABELS[provider]}</span></button>`;
  return `<div class="auth-brand"><span class="lp-wordmark" role="img" aria-label="Cactos IDE"></span></div>
    <h2 id="auth-title">${AUTH_COPY.login.title}</h2>
    <p class="auth-sub" id="auth-sub">${AUTH_COPY.login.sub}</p>
    <div class="auth-tabs" role="tablist" aria-label="Modo de acesso" data-auth-only="login register"><button type="button" role="tab" class="auth-tab active" data-auth-tab="login" aria-selected="true">Entrar</button><button type="button" role="tab" class="auth-tab" data-auth-tab="register" aria-selected="false">Criar conta</button></div>
    <div class="auth-social" data-auth-only="login register">${social('google')}${social('github')}</div>
    <div class="auth-divider" role="separator" data-auth-only="login register"><span id="auth-divider-label">${AUTH_COPY.login.divider}</span></div>
    <label data-auth-only="register">Nome<input name="name" autocomplete="name" placeholder="Seu nome" minlength="2" /></label>
    <label data-auth-only="login register recovery">E-mail<input name="email" type="email" autocomplete="email" placeholder="voce@empresa.com" required /></label>
    <label data-auth-only="login register">Senha<input name="password" type="password" autocomplete="current-password" minlength="8" placeholder="Mínimo de 8 caracteres" required /></label>
    <button class="recovery-link" type="button" data-action="forgot-password" data-auth-only="login">Esqueci minha senha</button>
    <label class="legal-consent" data-auth-only="register"><input name="termsAccepted" type="checkbox" /> <span>Aceito os <a href="/terms" target="_blank" rel="noreferrer">Termos de Uso</a>.</span></label>
    <label class="legal-consent" data-auth-only="register"><input name="privacyAccepted" type="checkbox" /> <span>Aceito a <a href="/privacy" target="_blank" rel="noreferrer">Política de Privacidade</a>.</span></label>
    <p class="auth-feedback" id="auth-feedback" role="alert" aria-live="polite" hidden></p>
    <button class="button button-dark auth-submit" type="submit" id="auth-submit"><span id="auth-submit-label">${AUTH_COPY.login.submit}</span> <span aria-hidden="true">→</span></button>
    <button class="recovery-link" type="button" data-action="back-to-login" data-auth-only="recovery">← Voltar para entrar</button>
    <small class="form-note">${apiBase ? 'Sessão segura via cookie HttpOnly. Não pedimos sua senha do Google ou do GitHub: o login acontece no site do provedor.' : 'API não configurada: defina VITE_CACTOS_API_URL para ativar a conta.'}</small>`;
}

function apiUrl(path: string) {
  return `${apiBase}${path}`;
}

function readWhatsAppUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (
      url.protocol !== 'https:' ||
      !['wa.me', 'api.whatsapp.com'].includes(url.hostname.toLowerCase())
    )
      return '';
    return url.toString();
  } catch {
    return '';
  }
}

function accountMethodsHtml(): string {
  const methods = state.accountMethods;
  if (!methods) return '<p class="form-note" aria-live="polite">Carregando métodos de acesso…</p>';
  const row = (label: string, detail: string, action = '') =>
    `<li><span><strong>${label}</strong><small>${detail}</small></span>${action}</li>`;
  const providers = (['google', 'github'] as const).map((provider) => {
    const linked = methods.identities.find((identity) => identity.provider === provider);
    return linked
      ? row(
          PROVIDER_LABELS[provider],
          escapeHtml(linked.login ?? linked.email ?? 'Vinculado'),
          `<button type="button" class="button button-small" data-unlink="${provider}">Desvincular</button>`,
        )
      : row(
          PROVIDER_LABELS[provider],
          'Não vinculado',
          `<button type="button" class="button button-small" data-link="${provider}">Vincular</button>`,
        );
  });
  return `<ul class="account-methods" aria-label="Métodos de acesso">${row('E-mail e senha', methods.passwordSet ? 'Senha definida' : 'Sem senha (use "Esqueci minha senha" para criar uma)')}${providers.join('')}</ul>`;
}

async function loadAccountMethods() {
  if (accountMethodsLoading || !state.user) return;
  accountMethodsLoading = true;
  try {
    state.accountMethods = await request<AccountMethods>('/api/auth/identities');
  } catch {
    state.accountMethods = { passwordSet: true, methods: 1, identities: [] };
  } finally {
    accountMethodsLoading = false;
    renderRoute();
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(apiUrl(path), {
    ...options,
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      ...(state.adminOtp && path.startsWith('/api/admin/')
        ? { 'x-cactos-admin-otp': state.adminOtp }
        : {}),
      ...(options.headers ?? {}),
    },
  }).catch(() => {
    // fetch só rejeita por falha de rede/CORS/servidor fora do ar: nunca mostra o texto técnico ao usuário.
    throw new Error(
      apiBase
        ? 'Não foi possível falar com o servidor da Cactos. Verifique sua conexão e tente novamente.'
        : 'A conta ainda não está disponível: a API não está configurada neste ambiente.',
    );
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (body.error === 'admin_mfa_required' || body.error === 'admin_mfa_rate_limited')
      state.adminOtp = '';
    const error = new Error(body.message ?? 'Não foi possível concluir a solicitação.');
    (error as Error & { code?: string }).code = body.error;
    throw error;
  }
  return body as T;
}

function stopSessionHeartbeat() {
  if (sessionHeartbeatTimer === null) return;
  window.clearInterval(sessionHeartbeatTimer);
  sessionHeartbeatTimer = null;
}

function startSessionHeartbeat() {
  if (sessionHeartbeatTimer !== null) return;
  const beat = async () => {
    if (!state.user) return;
    try {
      await request('/api/auth/heartbeat', { method: 'POST', body: '{}' });
    } catch (error) {
      if ((error as Error & { code?: string }).code !== 'unauthorized') return;
      state.user = null;
      state.adminOtp = '';
      stopSessionHeartbeat();
      renderRoute();
    }
  };
  void beat();
  sessionHeartbeatTimer = window.setInterval(() => void beat(), 15 * 60_000);
}

type Platform = 'macos' | 'windows' | 'linux';

/** Sistema da pessoa, ou null quando não dá para saber (celular ou navegador que esconde a plataforma). */
function detectedPlatform(): Platform | null {
  const os = detectDesktopOS();
  if (os === 'Windows') return 'windows';
  if (os === 'Linux') return 'linux';
  if (os === 'macOS') return 'macos';
  return null;
}

/**
 * Instaladores publicados por sistema. Espelha `requiredInstallers` em
 * services/api/src/github-releases.mjs: uma release só aparece se tiver os quatro.
 */
const INSTALLERS: Record<Platform, { kind: string; variants: Array<{ arch: 'arm64' | 'x64'; label: string }> }> = {
  macos: { kind: 'dmg', variants: [{ arch: 'arm64', label: 'Apple Silicon' }, { arch: 'x64', label: 'Intel' }] },
  windows: { kind: 'exe', variants: [{ arch: 'x64', label: 'Windows 10 e 11, 64 bits' }] },
  linux: { kind: 'AppImage', variants: [{ arch: 'x64', label: 'x86_64' }] },
};
const PLATFORM_ORDER: Platform[] = ['macos', 'windows', 'linux'];
const OS_ICONS: Record<Platform, string> = {
  macos: '<svg viewBox="0 0 24 24" aria-hidden="true" class="lp-os-icon"><path fill="currentColor" d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 4.22c.62-.75 1.04-1.8 1.01-2.85-.92.04-2.02.62-2.66 1.37-.56.65-1.06 1.71-1 2.76 1.04.08 2.07-.53 2.65-1.28z"/></svg>',
  windows: '<svg viewBox="0 0 24 24" aria-hidden="true" class="lp-os-icon"><path fill="currentColor" d="M3 5.4 10.4 4.4v7.1H3zM11.4 4.3 21 3v8.5h-9.6zM3 12.5h7.4v7.1L3 18.6zM11.4 12.5H21V21l-9.6-1.3z"/></svg>',
  linux: '<svg viewBox="0 0 24 24" aria-hidden="true" class="lp-os-icon"><path fill="currentColor" d="M12 2c-2.3 0-3.8 1.9-3.8 4.4 0 1.4.5 2.8 1 4-.9.5-1.8 1.3-2.4 2.3-1 1.6-1.7 3.6-1.4 5.1.2 1 .9 1.5 1.8 1.6.4.9 1.3 1.6 2.6 1.6.8 0 1.5-.3 2.2-.6.7.3 1.4.6 2.2.6 1.3 0 2.2-.7 2.6-1.6.9-.1 1.6-.6 1.8-1.6.3-1.5-.4-3.5-1.4-5.1-.6-1-1.5-1.8-2.4-2.3.5-1.2 1-2.6 1-4C15.8 3.9 14.3 2 12 2zm-1.3 3.4c.4 0 .7.4.7.9s-.3.9-.7.9-.7-.4-.7-.9.3-.9.7-.9zm2.6 0c.4 0 .7.4.7.9s-.3.9-.7.9-.7-.4-.7-.9.3-.9.7-.9zM12 8.3c.8 0 1.6.4 1.6.8S12.8 10 12 10s-1.6-.4-1.6-.9.8-.8 1.6-.8z"/></svg>',
};

function formatSize(bytes: number | null): string {
  if (!bytes) return '';
  return `${Math.round(bytes / 1_048_576)} MB`;
}

/** Instaladores da release carregada que servem para este sistema (filtrados pela arquitetura quando conhecida). */
function artifactsFor(platform: Platform) {
  if (publicReleaseStatus !== 'ready' || !publicRelease) return [];
  const list = publicRelease.artifacts.filter((artifact) => artifact.platform === platform);
  const exact = list.filter((artifact) => artifact.arch === detectedArchitecture);
  return exact.length ? exact : list;
}

function macOSArtifactFor(arch: 'arm64' | 'x64') {
  return publicReleaseStatus === 'ready'
    ? publicRelease?.artifacts.find((artifact) => artifact.platform === 'macos' && artifact.arch === arch) ??
        publishedDownloads.find((artifact) => artifact.platform === 'macos' && artifact.arch === arch)
    : publishedDownloads.find((artifact) => artifact.platform === 'macos' && artifact.arch === arch);
}

function publishedArtifactFor(platform: Platform, arch: 'arm64' | 'x64') {
  return publishedDownloads.find((artifact) => artifact.platform === platform && artifact.arch === arch);
}

function variantLabel(platform: Platform, arch: string): string {
  return INSTALLERS[platform].variants.find((variant) => variant.arch === arch)?.label ?? arch;
}

const DOWNLOAD_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14"/></svg>';

function downloadAttributes(platform: Platform, artifact: { arch: string; version: string; url: string; kind?: string | null }): string {
  const inManifest = publicReleaseStatus === 'ready' && Boolean(publicRelease?.artifacts.some((item) => item.platform === platform && item.arch === artifact.arch && item.version === artifact.version && item.url === artifact.url));
  const direct = inManifest ? '' : ` data-download-direct-url="${escapeHtml(artifact.url)}"`;
  const kind = artifact.kind ? ` data-download-kind="${escapeHtml(artifact.kind)}"` : '';
  return `data-download-platform="${platform}" data-download-arch="${escapeHtml(artifact.arch)}" data-download-version="${escapeHtml(artifact.version)}"${kind}${direct}`;
}

/**
 * Botões de download do hero, conforme o que se sabe da pessoa:
 * sistema conhecido com instalador pronto baixa direto; Mac sem chip conhecido mostra os dois;
 * sistema desconhecido mostra os três; celular explica que o app é para computador.
 */
function heroDownloadHtml(): string {
  const platform = detectedPlatform();
  const learn = '<a class="lp-button lp-button-ghost" href="#produto">Ver como funciona</a>';
  if (isMobileDevice()) {
    return `<div class="lp-hero-actions"><a class="lp-button lp-button-primary" href="#downloads">${DOWNLOAD_ICON}Ver os instaladores</a></div><p class="lp-hero-note">A Cactos é um app para computador. Abra este site no Mac, no Windows ou no Linux para instalar.</p>`;
  }
  if (!platform) {
    const choices = PLATFORM_ORDER.map((id) => `<a class="lp-os-choice" href="#download-${id}">${OS_ICONS[id]}<span><b>${PLATFORM_LABELS[id]}</b><small>Arquivo .${INSTALLERS[id].kind}</small></span></a>`).join('');
    return `<p class="lp-hero-note">Escolha o seu sistema:</p><div class="lp-os-choices">${choices}</div>`;
  }
  const kind = INSTALLERS[platform].kind;
  const ready = platform === 'macos'
    ? INSTALLERS.macos.variants.flatMap(({ arch }) => {
        const artifact = macOSArtifactFor(arch);
        return artifact ? [artifact] : [];
      })
    : artifactsFor(platform).filter((artifact) => artifact.kind?.toLowerCase() === INSTALLERS[platform].kind.toLowerCase());
  const others = PLATFORM_ORDER.filter((id) => id !== platform);
  const alsoFor = `<a class="lp-quiet-link" href="#downloads">Também para ${PLATFORM_LABELS[others[0]]} e ${PLATFORM_LABELS[others[1]]}</a>`;
  if (ready.length === 1) {
    const [artifact] = ready;
    const variant = platform === 'macos' ? ` com ${variantLabel(platform, artifact.arch)}` : '';
    return `<div class="lp-hero-actions"><button class="lp-button lp-button-primary" type="button" ${downloadAttributes(platform, artifact)}>${DOWNLOAD_ICON}Baixar para ${PLATFORM_LABELS[platform]}</button>${learn}</div><p class="lp-hero-note">Versão ${escapeHtml(artifact.version)} para ${PLATFORM_LABELS[platform]}${variant}, arquivo .${kind}${artifact.size ? ` de ${formatSize(artifact.size)}` : ''}.</p>${alsoFor}`;
  }
  if (ready.length > 1) {
    const buttons = ready.map((artifact, index) => `<button class="lp-button ${index === 0 ? 'lp-button-primary' : 'lp-button-ghost'}" type="button" ${downloadAttributes(platform, artifact)}>${index === 0 ? DOWNLOAD_ICON : ''}Mac com ${variantLabel(platform, artifact.arch)}</button>`).join('');
    return `<div class="lp-hero-actions">${buttons}</div><p class="lp-hero-note">Não deu para saber o chip do seu Mac. M1 ou mais novo é Apple Silicon. Confira em Sobre este Mac.</p>${alsoFor}`;
  }
  return `<div class="lp-hero-actions"><button class="lp-button lp-button-primary" type="button" data-action="download">${DOWNLOAD_ICON}Baixar para ${PLATFORM_LABELS[platform]}</button>${learn}</div><p class="lp-hero-note">Instalador .${kind} para ${PLATFORM_LABELS[platform]}.</p>${alsoFor}`;
}

/** Atualiza só os botões do hero quando a release ou a arquitetura chegam depois do render. */
function refreshHeroDownload(): void {
  const slot = document.querySelector<HTMLElement>('[data-hero-download]');
  if (!slot) return;
  slot.innerHTML = heroDownloadHtml();
  slot
    .querySelectorAll<HTMLElement>('[data-action="download"]')
    .forEach((element) => element.addEventListener('click', () => document.querySelector('#release-downloads')?.scrollIntoView({ behavior: 'smooth' })));
  bindDownloadActions(slot);
}

const PLATFORM_LABELS: Record<'macos' | 'windows' | 'linux', string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
};
/** Agentes do registro do desktop (`apps/desktop/src/lib/agent-meta.ts` e `agent-catalog.ts`). */
const AGENTS = [
  { name: 'Claude Code', logo: 'claude-ai-icon', cli: 'claude' },
  { name: 'Codex', logo: 'openai_dark', cli: 'codex' },
  { name: 'Gemini CLI', logo: 'gemini', cli: 'gemini' },
  { name: 'GitHub Copilot', logo: 'color-githubcopilot', cli: 'copilot' },
  { name: 'Cursor Agent', logo: 'mono-cursor', cli: 'cursor-agent' },
  { name: 'OpenCode', logo: 'mono-opencode', cli: 'opencode' },
  { name: 'Antigravity', logo: 'color-antigravity', cli: 'agy' },
  { name: 'Grok CLI', logo: 'mono-grok', cli: 'grok' },
  { name: 'Kiro', logo: 'color-kiro', cli: 'kiro-cli' },
  { name: 'Qwen Code', logo: 'color-qwen', cli: 'qwen' },
  { name: 'Goose', logo: 'mono-goose', cli: 'goose' },
  { name: 'Amp', logo: 'color-amp', cli: 'amp' },
  { name: 'Trae Agent', logo: 'color-trae', cli: 'trae-cli' },
];
const MODES = [
  { id: 'canvas', title: 'Canvas', text: 'Objetivo, agentes e terminais na mesma mesa, ligados entre si.' },
  { id: 'chat', title: 'Chat', text: 'Converse com Claude Code, Codex ou Gemini. Ele lê o projeto, propõe um plano e mostra o que mudou.' },
  { id: 'terminal', title: 'Terminal', text: 'O shell real do sistema, em abas, local ou num servidor via SSH.' },
];
const FLOATING_AGENTS = ['claude-ai-icon', 'openai_dark', 'gemini', 'mono-cursor', 'color-githubcopilot', 'mono-grok'];
const FAQ_ITEMS = [
  {
    question: 'Quais agentes funcionam com a Cactos?',
    answer:
      'No Chat: Claude Code, Codex e Gemini CLI. Em terminal, pelo canvas ou pelo menu +: também GitHub Copilot, Cursor Agent, Kiro, Antigravity, Grok, OpenCode, Qwen Code e outros, além de qualquer CLI que você cadastrar. A Cactos usa o login que você já tem em cada um.',
  },
  {
    question: 'Meu código vai para a nuvem?',
    answer:
      'Não pela Cactos. Projetos, terminais e o canvas rodam no seu computador. O código só chega ao provedor de um agente quando você inicia esse agente. Código, prompts, chats e comandos ficam fora da telemetria.',
  },
  {
    question: 'Quanto custa?',
    answer:
      'A Cactos IDE é gratuita, com uma conta Cactos. Os agentes continuam cobrados pelos próprios provedores, na assinatura que você já usa.',
  },
  {
    question: 'Como recebo as atualizações?',
    answer:
      'A página oferece sempre a versão atual. Depois de instalada, a Cactos também avisa quando uma atualização estiver disponível.',
  },
  {
    question: 'A Cactos é open source?',
    answer: 'Não. A Cactos IDE é um software proprietário.',
  },
];
const ICONS = {
  folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2h9A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>',
  agents: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><path d="M17.5 14v7M14 17.5h7"/></svg>',
  commit: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.5"/><path d="M3 12h5.5M15.5 12H21"/></svg>',
};

function render() {
  const platform = detectedPlatform();
  const words = 'Seus agentes de código, juntos numa IDE.'.split(' ');

  root.innerHTML = `
    <div class="lp">
      <header class="lp-nav">
        <a class="lp-brand" href="/" aria-label="Cactos IDE, início"><span class="lp-wordmark" aria-hidden="true"></span></a>
        <nav class="lp-links" aria-label="Seções"><a href="#agentes">Agentes</a><a href="#produto">Produto</a><a href="#como-funciona">Como funciona</a><a href="#faq">Perguntas</a><a href="/docs">Documentação</a></nav>
        <div class="lp-nav-actions"><button class="lp-link-button" type="button" data-action="login">${state.user ? 'Sua conta' : 'Entrar'}</button><button class="lp-button lp-button-small" type="button" data-action="download">Baixar</button></div>
      </header>

      <main>
        <section class="lp-hero">
          <div class="lp-hero-grid" aria-hidden="true"></div>
          <div class="lp-floaters" aria-hidden="true">${FLOATING_AGENTS.map((logo, index) => `<span class="lp-floater lp-floater-${index + 1}"><img src="/logos/${logo}.svg" alt="" width="34" height="34" /></span>`).join('')}</div>
          <a class="lp-pill" href="#downloads"><span class="lp-pill-dot"></span>Baixe a versão atual</a>
          <h1 aria-label="Seus agentes de código, juntos numa IDE.">${words.map((word, index) => `<span class="lp-word" style="--i:${index}" aria-hidden="true">${word}</span>`).join(' ')}</h1>
          <p class="lp-lead">Claude Code, Codex, Gemini e outros agentes lado a lado, com canvas, terminal e chat. Tudo roda no seu computador, com as assinaturas que você já tem.</p>
          <div class="lp-hero-download" data-hero-download>${heroDownloadHtml()}</div>
          <div class="lp-stage lp-tour" data-tour>
            <ol class="lp-tour-steps" role="tablist" aria-label="Como usar a Cactos em quatro passos">
              ${TOUR.map((step, index) => `<li><button type="button" role="tab" id="tour-tab-${index}" aria-controls="tour-tip" aria-selected="${index === 0}" data-tour-step="${index}"><span class="lp-tour-num">${index + 1}</span><span class="lp-tour-label">${step.title}</span><span class="lp-tour-progress" aria-hidden="true"></span></button></li>`).join('')}
            </ol>
            <figure class="lp-shot lp-shot-hero">
              <span class="lp-sweep" aria-hidden="true"></span>
              <img src="/shots/workspace-chat.webp" width="2880" height="1800" alt="Cactos IDE com a barra de projetos à esquerda, uma conversa com o Claude Code no centro e o painel do Git à direita, listando três arquivos alterados" fetchpriority="high" decoding="async" />
              <span class="lp-tour-clip" aria-hidden="true"><span class="lp-tour-spot"></span></span>
              <div class="lp-tour-tip" id="tour-tip" role="tabpanel" aria-live="polite">
                <span class="lp-tour-count"></span>
                <b class="lp-tour-title"></b>
                <p class="lp-tour-text"></p>
              </div>
            </figure>
          </div>
        </section>

        <div class="lp-marquee" aria-label="Agentes compatíveis">
          ${[0, 1].map((copy) => `<ul class="lp-marquee-track"${copy ? ' aria-hidden="true"' : ''}>${AGENTS.map((agent) => `<li><img src="/logos/${agent.logo}.svg" alt="" width="22" height="22" decoding="async" />${agent.name}</li>`).join('')}</ul>`).join('')}
        </div>

        <section class="lp-grow" id="ramos" aria-labelledby="ramos-title">
          <div class="lp-grow-sticky">
            <div class="lp-head lp-head-center">
              <h2 id="ramos-title">Um cacto, seis ramos.</h2>
              <p>Tudo o que você usa para trabalhar com agentes nasce do mesmo projeto.</p>
            </div>
            <div class="lp-cx lp-cx-grow">${cactusSvg({ pulses: true, idPrefix: 'grow' })}${branchNodes(true)}</div>
          </div>
        </section>

        <section class="lp-section lp-agents" id="agentes">
          <div class="lp-head" data-reveal>
            <h2>Traga os agentes que você já assina.</h2>
            <p>A Cactos encontra os CLIs instalados no seu computador e usa o login de cada um. Sem chave nova e sem revenda de tokens.</p>
          </div>
          <ul class="lp-agent-grid" data-stagger>
            ${AGENTS.map((agent) => `<li class="lp-agent"><span class="lp-agent-logo"><img src="/logos/${agent.logo}.svg" alt="" width="24" height="24" loading="lazy" decoding="async" /></span><span class="lp-agent-text"><b>${agent.name}</b><code>${agent.cli}</code></span></li>`).join('')}
            <li class="lp-agent lp-agent-any"><span class="lp-agent-logo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></span><span class="lp-agent-text"><b>Qualquer CLI</b><code>seu-agente</code></span></li>
          </ul>
        </section>

        <section class="lp-section lp-modes" id="produto">
          <div class="lp-modes-layout">
            <div class="lp-modes-side">
              <div class="lp-head" data-reveal>
                <h2>Três jeitos de trabalhar, no mesmo projeto.</h2>
                <p>Troque de modo sem perder o contexto. O projeto, os agentes e o histórico continuam os mesmos.</p>
              </div>
              <div class="lp-mode-list" role="tablist" aria-orientation="vertical" aria-label="Modos da Cactos" data-reveal>
                ${MODES.map((mode, index) => `<button class="lp-mode-tab" role="tab" type="button" id="tab-${mode.id}" aria-controls="panel-${mode.id}" aria-selected="${index === 0}" data-mode-tab="${mode.id}"><span class="lp-mode-icon">${featureIcon(mode.id)}</span><span class="lp-mode-text"><b>${mode.title}</b><span>${mode.text}</span></span><span class="lp-tab-progress" aria-hidden="true"></span></button>`).join('')}
              </div>
            </div>
            <div class="lp-window" data-reveal>
              <div class="lp-window-bar" aria-hidden="true"><i></i><i></i><i></i><span>acme-checkout</span></div>
              <div class="lp-mode" role="tabpanel" id="panel-canvas" aria-labelledby="tab-canvas" data-mode-panel="canvas">
                <div class="lp-cvs" data-canvas aria-label="Canvas com uma nota de objetivo ligada aos agentes Claude Code e Codex, que trabalham ao mesmo tempo, e a um terminal com o servidor de desenvolvimento">
                  <div class="lp-cvs-stage">
                    <svg class="lp-cvs-edges" viewBox="0 0 760 470" aria-hidden="true">
                      <path id="cvs-e1" d="M214 118 C240 118 236 92 262 92" />
                      <path id="cvs-e2" d="M214 150 C246 150 232 318 262 318" />
                      <path id="cvs-e3" d="M512 104 C536 104 532 168 556 168" />
                      <circle r="3"><animateMotion dur="1.8s" repeatCount="indefinite"><mpath href="#cvs-e1" /></animateMotion></circle>
                      <circle r="3"><animateMotion dur="2.4s" begin="0.6s" repeatCount="indefinite"><mpath href="#cvs-e2" /></animateMotion></circle>
                      <circle r="3"><animateMotion dur="1.6s" begin="0.3s" repeatCount="indefinite"><mpath href="#cvs-e3" /></animateMotion></circle>
                    </svg>
                    <div class="lp-cvs-node lp-cvs-note" style="left:14px;top:62px;width:200px">
                      <header><span class="lp-cvs-glyph">${featureIcon('tarefas')}</span><b>Objetivo</b><small>salvo</small></header>
                      <div class="lp-cvs-body"><p>Refatorar o checkout para suportar CEP internacional.</p><ul><li>Validar endereço no cliente</li><li>Manter os testes passando</li><li>Pedir aprovação antes do commit</li></ul></div>
                      <footer>23 palavras</footer>
                    </div>
                    <div class="lp-cvs-node" style="left:262px;top:20px;width:250px;height:196px">
                      <header><img src="/logos/claude-ai-icon.svg" alt="" width="14" height="14" /><b>Claude Code</b><small><i class="is-live"></i>rodando</small></header>
                      <div class="lp-cvs-log" data-live="claude"></div>
                    </div>
                    <div class="lp-cvs-node" style="left:262px;top:244px;width:250px;height:196px">
                      <header><img src="/logos/openai_dark.svg" alt="" width="14" height="14" /><b>Codex</b><small><i class="is-live"></i>revisando</small></header>
                      <div class="lp-cvs-log" data-live="codex"></div>
                    </div>
                    <div class="lp-cvs-node lp-cvs-term" style="left:556px;top:96px;width:190px;height:220px">
                      <header><span class="lp-cvs-glyph">${featureIcon('terminal')}</span><b>pnpm dev</b><small><i class="is-live"></i>rodando</small></header>
                      <div class="lp-cvs-log" data-live="term"></div>
                    </div>
                    <div class="lp-cvs-status"><i class="is-live"></i>Local Mac<span>4 nós / 3 conexões</span></div>
                  </div>
                </div>
              </div>
              <div class="lp-mode" role="tabpanel" id="panel-chat" aria-labelledby="tab-chat" data-mode-panel="chat" hidden>
                <div class="lp-chat">
                  <img class="lp-mode-shot" src="/shots/chat.webp" width="1530" height="780" alt="Conversa com o Claude Code: o pedido, o plano em três passos e o resumo das alterações" loading="lazy" decoding="async" />
                  <div class="lp-chat-composer" aria-hidden="true"><span class="lp-chat-placeholder">Descreva a tarefa ou faça uma pergunta…</span><span class="lp-chat-tools"><span class="lp-chat-agent"><img src="/logos/claude-ai-icon.svg" alt="" width="12" height="12" />Claude Code</span><span class="lp-chat-model">Modelo: padrão</span><span class="lp-chat-send"><svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6"/></svg></span></span></div>
                </div>
              </div>
              <div class="lp-mode" role="tabpanel" id="panel-terminal" aria-labelledby="tab-terminal" data-mode-panel="terminal" hidden>
                <div class="lp-terminal" data-terminal aria-label="Exemplo de sessão de terminal"></div>
              </div>
            </div>
          </div>
        </section>

        <section class="lp-section lp-steps" id="como-funciona">
          <div class="lp-head" data-reveal>
            <h2>Do zero ao primeiro diff em três passos.</h2>
          </div>
          <ol class="lp-step-list" data-reveal>
            <li><span class="lp-step-icon">${ICONS.folder}</span><b>Abra uma pasta</b><p>Um projeto local, um repositório Git ou uma pasta num servidor via SSH.</p></li>
            <li><span class="lp-step-icon">${ICONS.agents}</span><b>Escolha os agentes</b><p>A Cactos mostra os CLIs que já estão instalados. Use um ou vários ao mesmo tempo.</p></li>
            <li><span class="lp-step-icon">${ICONS.commit}</span><b>Revise e faça o commit</b><p>Veja cada arquivo alterado, coloque em stage e faça o commit sem sair do app.</p></li>
          </ol>
        </section>

        <section class="lp-section lp-split lp-review">
          <div class="lp-review-visual" data-reveal>
            <figure class="lp-shot lp-shot-git">
              <img src="/shots/git.webp" width="800" height="930" alt="Painel do Git na branch feat/checkout-cep com dois arquivos modificados e um novo arquivo de teste" loading="lazy" decoding="async" />
            </figure>
            <div class="lp-diff" aria-hidden="true">
              <div class="lp-diff-head"><span>src/checkout/validators.ts</span><span><em>+12</em> <s>−3</s></span></div>
              <code class="is-del">− export const isCep = (v: string) =&gt;</code>
              <code class="is-del">−   /^\\d{5}-?\\d{3}$/.test(v);</code>
              <code class="is-add">+ export function validatePostalCode(</code>
              <code class="is-add">+   country: Country, value: string,</code>
              <code class="is-add">+ ) {</code>
              <code class="is-add">+   return POSTAL[country].test(value);</code>
              <code class="is-add">+ }</code>
            </div>
          </div>
          <div class="lp-copy" data-reveal>
            <h2>Você revisa antes de qualquer commit.</h2>
            <p>O agente propõe as mudanças. O painel do Git mostra cada arquivo alterado, e você decide o que entra.</p>
            <ul class="lp-checks">
              <li>Diff por arquivo, stage e commit no próprio app</li>
              <li>Branch, upstream e commits à frente sempre à vista</li>
              <li>Pull request aberto direto do painel</li>
            </ul>
          </div>
        </section>

        <section class="lp-section lp-local">
          <div class="lp-head" data-reveal>
            <h2>Seu código fica onde está.</h2>
            <p>A Cactos é um app desktop. Projetos, terminais e canvas rodam na sua máquina.</p>
          </div>
          <div class="lp-bento" data-stagger>
            <article class="lp-card">
              <div class="lp-card-visual"><span class="lp-status"><span class="lp-status-dot"></span>Local Mac</span><span class="lp-status lp-status-muted">acme-checkout</span></div>
              <h3>Roda no seu computador</h3>
              <p>O app abre pastas, roda agentes e executa comandos direto no seu sistema.</p>
            </article>
            <article class="lp-card">
              <div class="lp-card-visual"><code class="lp-ssh">ssh dev@build-01<span class="lp-caret"></span></code></div>
              <h3>Também em servidores</h3>
              <p>Abra uma pasta remota via SSH e use agentes e terminais como se fosse local.</p>
            </article>
            <article class="lp-card">
              <div class="lp-card-visual lp-redacted"><span>código</span><span>prompts</span><span>chats</span><span>comandos</span></div>
              <h3>Fora da telemetria</h3>
              <p>Código, prompts, chats e comandos não entram nas métricas do produto.</p>
            </article>
          </div>
        </section>

        <section class="lp-section lp-download" id="downloads">
          <div class="lp-copy" data-reveal>
            <h2>Baixe para o seu sistema.</h2>
            <p>Gratuita para macOS, Windows e Linux. Instale, abra uma pasta e escolha um agente.</p>
          </div>
          <div class="public-release-panel" id="release-downloads" aria-live="polite" data-reveal>${renderPublicRelease()}</div>
        </section>

        <section class="lp-section lp-faq" id="faq">
          <h2 data-reveal>Perguntas frequentes</h2>
          <div class="lp-faq-list" data-stagger>${FAQ_ITEMS.map((item) => `<details><summary>${item.question}</summary><p>${item.answer}</p></details>`).join('')}</div>
        </section>

        <section class="lp-final" data-reveal>
          <div class="lp-final-mark" aria-hidden="true"><span></span><span></span><span></span><img src="/brand/cactos-mark-green.png" alt="" width="72" height="72" /></div>
          <h2>Abra uma pasta e comece.</h2>
          <p>Seus agentes já estão instalados. Falta o lugar para trabalhar com eles.</p>
          <button class="lp-button lp-button-primary" type="button" data-action="download">${platform ? `Baixar para ${PLATFORM_LABELS[platform]}` : 'Escolher meu sistema'}</button>
        </section>
      </main>

      <footer class="lp-footer" data-footer>
        <div class="lp-footer-top">
          <div class="lp-footer-brand" data-reveal>
            <a class="lp-brand" href="/" aria-label="Cactos IDE, início"><span class="lp-wordmark" aria-hidden="true"></span></a>
            <p>A IDE para trabalhar com vários agentes de código, no seu computador.</p>
            <span class="lp-footer-status"><span class="lp-status-dot"></span>Disponível para macOS, Windows e Linux</span>
          </div>
          <nav class="lp-footer-cols" aria-label="Rodapé" data-stagger>
            <div><h3>Produto</h3><a href="#agentes">Agentes</a><a href="#ramos">Funções</a><a href="#produto">Modos</a><a href="#como-funciona">Como funciona</a></div>
            <div><h3>Recursos</h3><a href="#downloads">Download</a><a href="/docs">Documentação</a><a href="#faq">Perguntas</a></div>
            <div><h3>Legal</h3><a href="/privacy">Privacidade</a><a href="/terms">Termos</a>${configuredWhatsAppUrl ? `<a href="${escapeHtml(configuredWhatsAppUrl)}" target="_blank" rel="noreferrer">WhatsApp</a>` : ''}</div>
          </nav>
        </div>
        <div class="lp-footer-mark" aria-hidden="true" data-reveal><span class="lp-footer-word">cactos</span><span class="lp-footer-word lp-footer-word-lit">cactos</span></div>
        <div class="lp-footer-bottom"><span>© 2026 Cactos IDE</span></div>
      </footer>
    </div>
    ${state.message || state.error ? `<div class="toast ${state.error ? 'toast-error' : ''}" role="status">${escapeHtml(state.error || state.message)}<button data-action="clear-toast" aria-label="Fechar">×</button></div>` : ''}
    <dialog id="auth-dialog"><form method="dialog" class="auth-card" id="auth-form" data-mode="login"><button class="dialog-close" type="button" aria-label="Fechar">×</button>${state.user ? `<span class="eyebrow">CONTA CACTOS</span><h2>Sua conta</h2><p>Você está conectado como <strong>${escapeHtml(state.user.email)}</strong>.</p>${accountMethodsHtml()}<button class="button button-quiet" type="button" data-action="logout-all">Sair de todos os dispositivos</button><button class="button button-dark" data-action="logout">Sair</button>` : authDialogGuestHtml()}</form></dialog>
  `;
  bindEvents();
  disposeLandingMotion = initLandingMotion(root);
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character] ??
      character,
  );
}

function renderPublicRelease(): string {
  const release = publicReleaseStatus === 'ready' ? publicRelease : null;
  const currentVersion = release?.version ?? publishedDownloads[0]?.version ?? null;
  const status =
    publicReleaseStatus === 'loading' && !currentVersion
      ? '<p class="release-status">Consultando a versão mais recente…</p>'
      : currentVersion
        ? `<p class="release-status"><strong>Versão atual ${escapeHtml(currentVersion)}</strong>${release ? `, publicada em ${new Date(release.publishedAt).toLocaleDateString('pt-BR')}` : ''}</p>`
        : '<p class="release-status">Ainda não há um instalador publicado. Os formatos de cada sistema aparecem abaixo.</p>';
  const detected = detectedPlatform();
  const order = detected ? [detected, ...PLATFORM_ORDER.filter((id) => id !== detected)] : PLATFORM_ORDER;
  const cards = order
    .map((platform) => {
      const { kind, variants } = INSTALLERS[platform];
  const files = variants
        .map((variant) => {
          const artifacts = platform === 'macos'
            ? [macOSArtifactFor(variant.arch)].filter(Boolean)
            : release?.artifacts.filter((item) => item.platform === platform && item.arch === variant.arch) ?? [publishedArtifactFor(platform, variant.arch)].filter(Boolean);
          if (artifacts.length) {
            return artifacts.map((artifact) => {
              if (!artifact) return '';
              const artifactKind = artifact.kind || kind;
              const recommended = platform === detected && artifactKind.toLowerCase() === kind.toLowerCase() && (variants.length === 1 || artifact.arch === detectedArchitecture);
              const size = formatSize(artifact.size);
              const formatLabel = artifacts.length > 1 ? ` · ${artifactKind === 'exe' ? 'Setup EXE' : artifactKind.toUpperCase()}` : '';
              return `<button type="button" class="release-file${recommended ? ' is-recommended' : ''}" ${downloadAttributes(platform, artifact)}><span><b>${variant.label}${formatLabel}</b><small>Arquivo .${artifactKind}${size ? `, ${size}` : ''}</small></span><span class="release-get">${DOWNLOAD_ICON}<span data-download-label>Baixar</span></span></button>`;
            }).join('');
          }
          return `<div class="release-file is-pending"><span><b>${variant.label}</b><small>Arquivo .${kind}</small></span><span class="release-get">${publicReleaseStatus === 'loading' ? 'Carregando' : platform === 'macos' ? 'Não publicado' : 'Em breve'}</span></div>`;
        })
        .join('');
      return `<section class="release-os${platform === detected ? ' is-current' : ''}" id="download-${platform}"><header>${OS_ICONS[platform]}<b>${PLATFORM_LABELS[platform]}</b>${platform === detected ? '<span class="release-badge">Seu sistema</span>' : ''}</header>${files}</section>`;
    })
    .join('');
  const notes = release ? `<details><summary>Notas da versão</summary><p>${escapeHtml(release.notes || 'Sem notas publicadas.')}</p></details>` : '';
  return `${status}<div class="release-os-grid">${cards}</div>${notes}<p class="release-arch-hint">No Mac, escolha Apple Silicon para chips M1 ou mais novos e Intel para processadores Intel. O chip aparece em Sobre este Mac.</p><p class="release-arch-hint">Na primeira abertura, o macOS e o Windows pedem uma confirmação, porque os instaladores ainda não têm certificado da Apple nem da Microsoft. <a href="/docs/instalacao#avisos-de-seguranca-na-primeira-abertura">Veja como liberar o app</a>.</p>`;
}

function refreshReleasePanel(): void {
  const panel = document.querySelector<HTMLElement>('#release-downloads');
  if (!panel) return;
  panel.innerHTML = renderPublicRelease();
  bindDownloadActions(panel);
  refreshHeroDownload();
}

async function loadPublishedDownloads(): Promise<void> {
  try {
    publishedDownloads = await fetchPublishedDownloads();
  } catch {
    publishedDownloads = [];
  }
  refreshReleasePanel();
}

async function loadPublicRelease(options: { fallbackToBeta?: boolean } = {}): Promise<void> {
  const channel = selectedReleaseChannel;
  publicReleaseStatus = 'loading';
  refreshReleasePanel();
  try {
    const result = await request<PublicRelease>(`/api/releases/${channel}`);
    if (channel !== selectedReleaseChannel) return;
    // Sem API (dev local), a resposta chega vazia: trata como indisponível em vez de quebrar o render.
    if (!Array.isArray(result?.artifacts)) throw new Error('release inválida');
    publicRelease = result;
    publicReleaseStatus = 'ready';
  } catch {
    if (channel !== selectedReleaseChannel) return;
    if (channel === 'production' && options.fallbackToBeta) {
      selectedReleaseChannel = 'beta';
      await loadPublicRelease();
      return;
    }
    publicRelease = null;
    publicReleaseStatus = 'unavailable';
  }
  refreshReleasePanel();
}

function downloadIntentFrom(element: HTMLElement): DownloadIntent | null {
  const platform = element.dataset.downloadPlatform;
  const arch = element.dataset.downloadArch;
  const version = element.dataset.downloadVersion?.trim() ?? '';
  const kind = element.dataset.downloadKind?.trim();
  const directUrl = element.dataset.downloadDirectUrl;
  if (!['macos', 'windows', 'linux'].includes(platform ?? '') || !['arm64', 'x64'].includes(arch ?? '') || !version) return null;
  if (directUrl && !trustedReleaseUrl(directUrl)) return null;
  return { platform, arch, version, ...(kind ? { kind } : {}), ...(directUrl ? { directUrl } : {}) } as DownloadIntent;
}

async function performDownload(intent: DownloadIntent, trigger?: HTMLButtonElement) {
  if (downloadInProgress) return;
  if (!state.user) {
    savePendingDownload(intent);
    showAuth(true);
    return;
  }
  downloadInProgress = true;
  const status = trigger?.querySelector<HTMLElement>('[data-download-label]');
  const previousStatus = status?.textContent ?? '';
  if (trigger) {
    trigger.disabled = true;
    trigger.setAttribute('aria-busy', 'true');
  }
  if (status) status.textContent = 'Preparando…';
  try {
    if (intent.directUrl) {
      if (!trustedReleaseUrl(intent.directUrl)) throw new Error('O endereço deste instalador não é confiável.');
      savePendingDownload(null);
      window.location.assign(intent.directUrl);
      return;
    }
    const result = await request<{ downloadUrl: string }>('/api/downloads/grant', {
      method: 'POST',
      body: JSON.stringify({ platform: intent.platform, arch: intent.arch, version: intent.version, kind: intent.kind }),
    });
    savePendingDownload(null);
    window.location.assign(apiUrl(result.downloadUrl));
  } catch (caught) {
    const error = caught as Error & { code?: string };
    if (error.code === 'unauthorized') {
      state.user = null;
      stopSessionHeartbeat();
      savePendingDownload(intent);
      renderRoute();
      showAuth(true);
    } else {
      savePendingDownload(null);
      setFeedback(error.message, true);
    }
  } finally {
    downloadInProgress = false;
    if (trigger?.isConnected) {
      trigger.disabled = false;
      trigger.removeAttribute('aria-busy');
    }
    if (status?.isConnected) status.textContent = previousStatus;
  }
}

function bindDownloadActions(scope: ParentNode) {
  scope.querySelectorAll<HTMLButtonElement>('[data-download-platform]').forEach((button) =>
    button.addEventListener('click', () => {
      const intent = downloadIntentFrom(button);
      if (intent) void performDownload(intent, button);
    }),
  );
}

function resumePendingDownload() {
  if (state.user && pendingDownload) void performDownload(pendingDownload);
}

function showAuth(forDownload = false) {
  authContext = forDownload ? 'download' : 'default';
  const dialog = document.querySelector<HTMLDialogElement>('#auth-dialog');
  const form = dialog?.querySelector<HTMLFormElement>('#auth-form');
  if (form && !state.user) applyAuthMode(form, 'login');
  if (dialog && !dialog.open) dialog.showModal();
}
function setFeedback(message: string, error = false) {
  state.message = error ? '' : message;
  state.error = error ? message : '';
  renderRoute();
  if (!error)
    window.setTimeout(() => {
      state.message = '';
      renderRoute();
    }, 4500);
}

function renderVerify() {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  root.innerHTML = `<div class="auth-page"><div class="auth-card"><span class="eyebrow">CONTA CACTOS</span><h1>Verificando seu e-mail</h1><p id="verification-status">Aguarde enquanto confirmamos o endereço.</p><a class="button button-dark" href="/">Voltar para a Cactos IDE</a></div></div>`;
  const status = document.querySelector<HTMLParagraphElement>('#verification-status');
  if (!token) {
    if (status) status.textContent = 'O link não contém um token de verificação.';
    return;
  }
  void request<{ message?: string }>(`/api/auth/verify?token=${encodeURIComponent(token)}`)
    .then((result) => {
      if (status) status.textContent = result.message ?? 'E-mail verificado. Você já pode entrar.';
    })
    .catch((error: Error) => {
      if (status) status.textContent = error.message;
    });
}

function renderPasswordReset() {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  root.innerHTML = `<div class="auth-page"><form class="auth-card" id="reset-form"><span class="eyebrow">CONTA CACTOS</span><h1>Defina uma nova senha</h1><p>O token é de uso único e expira em uma hora.</p><input name="password" type="password" minlength="8" required placeholder="Nova senha" autocomplete="new-password" /><button class="button button-dark" type="submit">Salvar senha <span>→</span></button><a class="button button-quiet" href="/">Voltar para a Cactos IDE</a><p id="reset-status" role="status"></p></form></div>`;
  const form = document.querySelector<HTMLFormElement>('#reset-form');
  const status = document.querySelector<HTMLParagraphElement>('#reset-status');
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const password = String(new FormData(form).get('password') ?? '');
    void request<{ message?: string }>('/api/auth/password-reset/complete', {
      method: 'POST',
      body: JSON.stringify({ token, password }),
    })
      .then((result) => {
        if (status) status.textContent = result.message ?? 'Senha alterada.';
      })
      .catch((error: Error) => {
        if (status) status.textContent = error.message;
      });
  });
}


type AdminFilters = { periodDays: number; platform: string; version: string };
type AdminMetrics = {
  generatedAt: string;
  filters: AdminFilters;
  onlineEstimate: { count: number; timeoutMinutes: number; note: string };
  accounts: { total: number; newLast30Days: number };
  activity: { dau: number; mau: number };
  sessions: { active: number; users: number };
  downloads: Array<{
    platform: string | null;
    arch: string | null;
    version: string | null;
    stage: string;
    count: number;
  }>;
  funnel: Array<{ event_type: string; users: number; events: number }>;
};
type AdminHealth = {
  generatedAt: string;
  filters: AdminFilters;
  windowHours: number;
  note: string;
  services: Array<{
    source: string | null;
    platform: string | null;
    version: string | null;
    samples: number;
    averageDurationMs: number | null;
    lastSeenAt: string | null;
  }>;
  errors: Array<{
    errorCode: string | null;
    source: string | null;
    platform: string | null;
    version: string | null;
    count: number;
    lastSeenAt: string | null;
  }>;
};
type AdminUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  email_verified: number;
  created_at: string;
  last_login_at: string | null;
  blocked_at: string | null;
};
type AdminReleaseArtifact = {
  platform: string;
  arch: string;
  kind: string;
  version: string;
  sha256: string;
  size: number | null;
  url: string;
};
type AdminRelease = {
  configured: { version: string; artifacts: AdminReleaseArtifact[] } | null;
  draft: {
    id: string;
    version: string;
    changelog: string;
    announcement: string;
    manifest: { version: string; artifacts: AdminReleaseArtifact[] };
    updatedAt: string;
  } | null;
  publication: { enabled: boolean; message: string };
};

function adminMetricsQuery(filters = state.adminFilters) {
  const params = new URLSearchParams();
  if (filters.periodDays) params.set('periodDays', filters.periodDays);
  if (filters.platform.trim()) params.set('platform', filters.platform.trim());
  if (filters.version.trim()) params.set('version', filters.version.trim());
  const query = params.toString();
  return query ? `?${query}` : '';
}

function downloadAdminAggregate(metrics: AdminMetrics) {
  const payload = JSON.stringify(
    {
      generatedAt: metrics.generatedAt,
      filters: metrics.filters,
      accounts: metrics.accounts,
      activity: metrics.activity,
      sessions: metrics.sessions,
      downloads: metrics.downloads,
      funnel: metrics.funnel,
    },
    null,
    2,
  );
  const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `cactos-admin-metricas-${metrics.filters.periodDays}d.json`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function renderAdmin() {
  root.innerHTML = `<div class="admin-shell"><header class="topbar"><a class="brand" href="/"><img class="brand-mark-image" src="/brand/cactos-mark-green.png" alt="" aria-hidden="true" /><span>cactos</span></a><div class="top-actions"><a class="link-button" href="/">Voltar à landing</a>${state.user ? '<button class="button button-small" data-action="logout">Sair</button>' : ''}</div></header><main class="admin-main"><span class="eyebrow">CONSOLE PRIVADO · CACTOS</span><h1>Saúde do produto</h1><p class="admin-intro">Métricas agregadas de adoção e operação. Conteúdo privado de trabalho não entra neste painel.</p><div id="admin-content" class="admin-content">${state.user ? '<p class="admin-loading">Carregando métricas autorizadas…</p>' : '<div class="admin-empty"><h2>Login administrativo necessário</h2><p>Entre pela landing com uma conta autorizada e abra novamente /admin.</p><a class="button button-dark" href="/">Ir para login <span>→</span></a></div>'}</div></main></div>`;
  document.querySelector('[data-action="logout"]')?.addEventListener('click', () => {
    void request('/api/auth/logout', { method: 'POST', body: '{}' }).then(() => {
      stopSessionHeartbeat();
      state.user = null;
      state.adminOtp = '';
      renderAdmin();
    });
  });
  if (!state.user) return;
  void request<AdminMetrics>(`/api/admin/metrics${adminMetricsQuery()}`)
    .then((metrics) => {
      const content = document.querySelector<HTMLDivElement>('#admin-content');
      if (!content) return;
      content.innerHTML = `<section class="admin-card admin-filter-card"><form id="admin-metric-filters" class="admin-filter-form"><label>Período<select name="periodDays"><option value="1" ${state.adminFilters.periodDays === '1' ? 'selected' : ''}>Últimas 24 horas</option><option value="7" ${state.adminFilters.periodDays === '7' ? 'selected' : ''}>Últimos 7 dias</option><option value="30" ${state.adminFilters.periodDays === '30' ? 'selected' : ''}>Últimos 30 dias</option><option value="90" ${state.adminFilters.periodDays === '90' ? 'selected' : ''}>Últimos 90 dias</option></select></label><label>SO<input name="platform" value="${escapeHtml(state.adminFilters.platform)}" placeholder="macos / windows / linux" maxlength="40" /></label><label>Versão<input name="version" value="${escapeHtml(state.adminFilters.version)}" placeholder="0.1.0" maxlength="40" /></label><div class="admin-filter-actions"><button class="button button-dark button-small" type="submit">Aplicar filtros</button><button class="button button-quiet button-small" type="button" data-admin-export>Exportar JSON agregado</button></div></form><p class="form-note">Filtros de período, SO e versão se aplicam aos eventos consentidos; o total de contas e sessões é mostrado como visão operacional.</p></section><div id="admin-mfa-settings"></div><div class="metric-grid"><article><small>CONTAS</small><strong>${metrics.accounts.total}</strong><span>+${metrics.accounts.newLast30Days} no período</span></article><article><small>DAU / MAU</small><strong>${metrics.activity.dau} / ${metrics.activity.mau}</strong><span>usuários distintos com evento</span></article><article><small>ONLINE AGORA</small><strong>${metrics.onlineEstimate.count}</strong><span>${metrics.onlineEstimate.note}</span></article><article><small>SESSÕES ATIVAS</small><strong>${metrics.sessions.active}</strong><span>${metrics.sessions.users} contas com sessão válida</span></article></div><section class="admin-card"><div class="admin-card-heading"><div><small>FUNIL CONSENTIDO</small><h2>Adoção</h2></div><span>${new Date(metrics.generatedAt).toLocaleString('pt-BR')}</span></div><div class="funnel-list">${metrics.funnel.length ? metrics.funnel.map((item) => `<div><b>${escapeHtml(item.event_type)}</b><span>${item.users} usuários · ${item.events} eventos</span></div>`).join('') : '<p>Nenhum evento de produto registrado.</p>'}</div></section><section class="admin-card"><div class="admin-card-heading"><div><small>DOWNLOADS</small><h2>Solicitações e transferências</h2></div><span>Autorização não equivale a transferência concluída.</span></div><div class="funnel-list">${metrics.downloads.length ? metrics.downloads.map((item) => `<div><b>${escapeHtml(item.platform ?? 'desconhecida')} · ${escapeHtml(item.arch ?? 'desconhecida')} · ${escapeHtml(item.stage ?? 'estado desconhecido')}</b><span>${item.count} eventos · ${escapeHtml(item.version ?? 'sem versão')}</span></div>`).join('') : '<p>Nenhum evento de download registrado.</p>'}</div></section><div id="admin-health"><p class="admin-loading">Carregando saúde técnica…</p></div><div id="admin-releases"><p class="admin-loading">Carregando manifesto de releases…</p></div><div id="admin-management"><p class="admin-loading">Carregando gestão de contas…</p></div>`;
      content
        .querySelector<HTMLFormElement>('#admin-metric-filters')
        ?.addEventListener('submit', (event) => {
          event.preventDefault();
          const form = event.currentTarget as HTMLFormElement;
          const data = new FormData(form);
          state.adminFilters = {
            periodDays: String(data.get('periodDays') ?? '30'),
            platform: String(data.get('platform') ?? ''),
            version: String(data.get('version') ?? ''),
          };
          renderAdmin();
        });
      content
        .querySelector<HTMLButtonElement>('[data-admin-export]')
        ?.addEventListener('click', () => downloadAdminAggregate(metrics));
      void loadAdminHealth(
        document.querySelector<HTMLDivElement>('#admin-health'),
        state.adminFilters,
      );
      void loadAdminManagement(
        document.querySelector<HTMLDivElement>('#admin-management'),
        state.adminUserQuery,
      );
      void loadAdminReleases(document.querySelector<HTMLDivElement>('#admin-releases'));
      void loadAdminMfaSettings(document.querySelector<HTMLDivElement>('#admin-mfa-settings'));
    })
    .catch((error: Error & { code?: string }) => {
      const content = document.querySelector<HTMLDivElement>('#admin-content');
      if (!content) return;
      if (error.code === 'admin_mfa_enrollment_required') {
        content.innerHTML = '<div id="admin-mfa-settings"></div>';
        void loadAdminMfaSettings(document.querySelector<HTMLDivElement>('#admin-mfa-settings'));
      } else if (error.code === 'admin_mfa_required') {
        content.innerHTML = `<div class="admin-empty"><h2>Confirmação MFA necessária</h2><p>${escapeHtml(error.message)}</p><form id="admin-mfa-form" class="admin-mfa-form"><input name="otp" autocomplete="one-time-code" maxlength="40" placeholder="Código autenticador ou recuperação" required /><button class="button button-dark" type="submit">Continuar</button></form></div>`;
        document
          .querySelector<HTMLFormElement>('#admin-mfa-form')
          ?.addEventListener('submit', (event) => {
            event.preventDefault();
            const form = event.currentTarget as HTMLFormElement;
            state.adminOtp = String(new FormData(form).get('otp') ?? '');
            renderAdmin();
          });
      } else
        content.innerHTML = `<div class="admin-empty"><h2>Acesso não disponível</h2><p>${escapeHtml(error.message)}</p><a class="button button-dark" href="/">Voltar</a></div>`;
    });
}

type AdminMfaStatus = {
  required: boolean;
  enabled: boolean;
  encryptionAvailable: boolean;
  recoveryCodesRemaining: number;
};

async function loadAdminMfaSettings(container: HTMLDivElement | null) {
  if (!container) return;
  try {
    const status = await request<AdminMfaStatus>('/api/admin/mfa/status');
    const heading =
      '<div class="admin-card-heading"><div><small>SEGURANÇA DA CONTA</small><h2>MFA individual</h2></div></div>';
    if (!status.encryptionAvailable) {
      container.innerHTML = `<section class="admin-card">${heading}<p>A chave de cifragem MFA não está configurada no servidor. Nenhum segredo será criado até a configuração segura.</p></section>`;
      return;
    }
    if (!status.enabled) {
      container.innerHTML = `<section class="admin-card">${heading}<p>${status.required ? 'A política exige MFA individual antes de abrir o console.' : 'Ative um autenticador TOTP para proteger sua conta administrativa.'}</p><form id="admin-mfa-enroll-form" class="admin-mfa-form"><label>Confirme sua senha<input name="password" type="password" autocomplete="current-password" required /></label><button class="button button-dark" type="submit">Configurar autenticador</button></form><p class="form-note" data-mfa-feedback role="status"></p></section>`;
      container
        .querySelector<HTMLFormElement>('#admin-mfa-enroll-form')
        ?.addEventListener('submit', (event) => {
          event.preventDefault();
          const form = event.currentTarget as HTMLFormElement;
          const password = String(new FormData(form).get('password') ?? '');
          const feedback = container.querySelector<HTMLElement>('[data-mfa-feedback]');
          void request<{ secret: string; otpauthUrl: string }>('/api/admin/mfa/enroll', {
            method: 'POST',
            body: JSON.stringify({ password }),
          })
            .then((enrollment) => {
              container.innerHTML = `<section class="admin-card">${heading}<p>Adicione esta chave manualmente ao seu autenticador. Ela é mostrada somente durante esta configuração.</p><code class="mfa-secret">${escapeHtml(enrollment.secret)}</code><form id="admin-mfa-confirm-form" class="admin-mfa-form"><label>Código de 6 dígitos do autenticador<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required /></label><button class="button button-dark" type="submit">Verificar e ativar</button></form><p class="form-note" data-mfa-feedback role="status"></p></section>`;
              container
                .querySelector<HTMLFormElement>('#admin-mfa-confirm-form')
                ?.addEventListener('submit', (confirmEvent) => {
                  confirmEvent.preventDefault();
                  const confirmForm = confirmEvent.currentTarget as HTMLFormElement;
                  const code = String(new FormData(confirmForm).get('code') ?? '');
                  void request<{ recoveryCodes: string[] }>('/api/admin/mfa/confirm', {
                    method: 'POST',
                    body: JSON.stringify({ code }),
                  })
                    .then((confirmed) => {
                      container.innerHTML = `<section class="admin-card">${heading}<h3>Fator ativado</h3><p>Guarde estes códigos em local seguro. Cada código pode ser usado uma única vez e não será exibido novamente.</p><div class="mfa-recovery-codes">${confirmed.recoveryCodes.map((recoveryCode) => `<code>${escapeHtml(recoveryCode)}</code>`).join('')}</div><label class="mfa-saved-confirmation"><input type="checkbox" data-mfa-saved /> Salvei meus códigos de recuperação</label><button class="button button-dark" type="button" data-mfa-continue disabled>Continuar para o console</button></section>`;
                      const saved = container.querySelector<HTMLInputElement>('[data-mfa-saved]');
                      const continueButton =
                        container.querySelector<HTMLButtonElement>('[data-mfa-continue]');
                      saved?.addEventListener('change', () => {
                        if (continueButton) continueButton.disabled = !saved.checked;
                      });
                      continueButton?.addEventListener('click', () => {
                        state.adminOtp = code;
                        renderAdmin();
                      });
                    })
                    .catch((error: Error) => {
                      const feedbackNode =
                        container.querySelector<HTMLElement>('[data-mfa-feedback]');
                      if (feedbackNode) feedbackNode.textContent = error.message;
                    });
                });
            })
            .catch((error: Error) => {
              if (feedback) feedback.textContent = error.message;
            });
        });
      return;
    }
    container.innerHTML = `<section class="admin-card">${heading}<p>MFA ativo nesta conta. Códigos de recuperação restantes: ${status.recoveryCodesRemaining}.</p>${status.required ? '<p class="form-note">O MFA é obrigatório pela política do servidor e não pode ser desativado aqui.</p>' : '<form id="admin-mfa-disable-form" class="admin-mfa-form"><label>Senha<input name="password" type="password" autocomplete="current-password" required /></label><label>Código TOTP ou recuperação<input name="code" autocomplete="one-time-code" required /></label><button class="button button-quiet" type="submit">Desativar MFA</button></form>'}<p class="form-note" data-mfa-feedback role="status"></p></section>`;
    container
      .querySelector<HTMLFormElement>('#admin-mfa-disable-form')
      ?.addEventListener('submit', (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const feedback = container.querySelector<HTMLElement>('[data-mfa-feedback]');
        void request('/api/admin/mfa/disable', {
          method: 'POST',
          body: JSON.stringify({
            password: new FormData(form).get('password'),
            code: new FormData(form).get('code'),
          }),
        })
          .then(() => {
            state.adminOtp = '';
            renderAdmin();
          })
          .catch((error: Error) => {
            if (feedback) feedback.textContent = error.message;
          });
      });
  } catch (error) {
    container.innerHTML = `<section class="admin-card"><div class="admin-card-heading"><div><small>SEGURANÇA DA CONTA</small><h2>MFA individual</h2></div></div><p>${escapeHtml((error as Error).message)}</p></section>`;
  }
}

async function loadAdminHealth(container: HTMLDivElement | null, filters = state.adminFilters) {
  if (!container) return;
  try {
    const health = await request<AdminHealth>(`/api/admin/health${adminMetricsQuery(filters)}`);
    const serviceRows = health.services
      .map(
        (item) =>
          `<div><b>${escapeHtml(item.source ?? 'serviço desconhecido')} · ${escapeHtml(item.platform ?? 'plataforma desconhecida')}</b><span>${item.samples} sinais · ${item.averageDurationMs == null ? 'latência não informada' : `${item.averageDurationMs} ms médios`}</span></div>`,
      )
      .join('');
    const errorRows = health.errors
      .map(
        (item) =>
          `<div><b>${escapeHtml(item.errorCode ?? 'erro sem código')}</b><span>${item.count} ocorrências · ${escapeHtml(item.source ?? 'origem desconhecida')}</span></div>`,
      )
      .join('');
    container.innerHTML = `<section class="admin-card"><div class="admin-card-heading"><div><small>SAÚDE TÉCNICA · ÚLTIMAS ${health.windowHours}H</small><h2>Disponibilidade e erros</h2></div><span>${new Date(health.generatedAt).toLocaleString('pt-BR')}</span></div><p class="form-note">${escapeHtml(health.note)}</p><div class="funnel-list">${serviceRows || '<p>Nenhum sinal de saúde recebido.</p>'}</div>${errorRows ? `<h3 class="admin-subheading">Erros sanitizados</h3><div class="funnel-list">${errorRows}</div>` : ''}</section>`;
  } catch (error) {
    container.innerHTML = `<section class="admin-card"><p class="form-note">Não foi possível carregar a saúde técnica: ${escapeHtml((error as Error).message)}</p></section>`;
  }
}

async function loadAdminReleases(container: HTMLDivElement | null) {
  if (!container) return;
  try {
    const release = await request<AdminRelease>('/api/admin/releases');
    const draft = release.draft;
    const manifest = draft?.manifest ?? release.configured;
    const artifactsJson = manifest ? JSON.stringify(manifest.artifacts, null, 2) : '[]';
    const configured = release.configured
      ? `<section class="admin-card"><div class="admin-card-heading"><div><small>RELEASE ATIVA</small><h2>Versão ${escapeHtml(release.configured.version)}</h2></div><span>${release.configured.artifacts.length} artefatos</span></div><div class="funnel-list">${release.configured.artifacts.map((artifact) => `<div><b>${escapeHtml(artifact.platform)} · ${escapeHtml(artifact.arch)} · ${escapeHtml(artifact.kind)}</b><span>${escapeHtml(artifact.url)} · SHA-256 ${escapeHtml(artifact.sha256.slice(0, 12))}…</span></div>`).join('')}</div></section>`
      : '<section class="admin-card"><p class="form-note">Nenhum manifesto ativo está configurado neste ambiente.</p></section>';
    container.innerHTML = `${configured}<section class="admin-card"><div class="admin-card-heading"><div><small>GESTÃO SEGURA · RASCUNHO</small><h2>${draft ? `Editar ${escapeHtml(draft.version)}` : 'Preparar próxima release'}</h2></div><span>${draft ? `Atualizado ${new Date(draft.updatedAt).toLocaleString('pt-BR')}` : 'não publicado'}</span></div><p class="form-note">${escapeHtml(release.publication.message)}</p><form id="admin-release-form" class="admin-release-form"><label>Versão<input name="version" required pattern="\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?" value="${escapeHtml(manifest?.version ?? '')}" placeholder="1.2.3" /></label><label>Changelog<textarea name="changelog" maxlength="12000" rows="4" placeholder="Alterações desta versão">${escapeHtml(draft?.changelog ?? '')}</textarea></label><label>Mensagem de atualização<textarea name="announcement" maxlength="2000" rows="2" placeholder="Mensagem opcional para usuários">${escapeHtml(draft?.announcement ?? '')}</textarea></label><label>Artefatos JSON<textarea name="artifacts" required rows="8" spellcheck="false">${escapeHtml(artifactsJson)}</textarea></label><button class="button button-dark" type="submit">Salvar rascunho</button><p id="admin-release-feedback" class="form-note" role="status"></p></form></section>`;
    container
      .querySelector<HTMLFormElement>('#admin-release-form')
      ?.addEventListener('submit', (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const data = new FormData(form);
        const feedback = container.querySelector<HTMLParagraphElement>('#admin-release-feedback');
        let artifacts: unknown;
        try {
          artifacts = JSON.parse(String(data.get('artifacts') ?? '[]'));
        } catch {
          if (feedback) feedback.textContent = 'Artefatos JSON inválidos.';
          return;
        }
        void request<{ publication: { message: string } }>('/api/admin/release-drafts', {
          method: 'POST',
          body: JSON.stringify({
            version: data.get('version'),
            changelog: data.get('changelog'),
            announcement: data.get('announcement'),
            artifacts,
          }),
        })
          .then((result) => {
            if (feedback) feedback.textContent = result.publication.message;
            void loadAdminReleases(container);
          })
          .catch((error: Error) => {
            if (feedback) feedback.textContent = error.message;
          });
      });
  } catch (error) {
    container.innerHTML = `<section class="admin-card"><div class="admin-card-heading"><div><small>RELEASES CONFIGURADAS</small><h2>Indisponível</h2></div></div><p>${escapeHtml((error as Error).message)}</p><p class="form-note">O manifesto é validado antes de liberar downloads; nenhuma publicação é feita pelo console.</p></section>`;
  }
}

async function loadAdminManagement(container: HTMLDivElement | null, query = state.adminUserQuery) {
  if (!container) return;
  try {
    const userParams = new URLSearchParams();
    if (query.trim()) userParams.set('q', query.trim());
    const [userResult, auditResult] = await Promise.all([
      request<{ users: AdminUser[]; query?: string }>(
        `/api/admin/users${userParams.toString() ? `?${userParams.toString()}` : ''}`,
      ),
      request<{ actions: Array<{ action: string; target_id: string | null; created_at: string }> }>(
        '/api/admin/audit',
      ),
    ]);
    container.innerHTML = `<section class="admin-card"><div class="admin-card-heading"><div><small>GESTÃO</small><h2>Contas e sessões</h2></div><span>${userResult.users.length} exibidas</span></div><form id="admin-user-search" class="admin-user-search"><input name="q" value="${escapeHtml(query)}" placeholder="Buscar por nome ou e-mail" maxlength="120" /><button class="button button-small button-dark" type="submit">Buscar</button><button class="button button-small button-quiet" type="button" data-admin-clear-search>Limpar</button></form><div class="admin-users">${userResult.users.map((user) => `<article class="admin-user-row"><div><b>${escapeHtml(user.name)}</b><span>${escapeHtml(user.email)} · ${user.email_verified ? 'e-mail verificado' : 'não verificado'}</span><small>${user.last_login_at ? `Último login: ${new Date(user.last_login_at).toLocaleString('pt-BR')}` : 'Nunca entrou'}${user.blocked_at ? ' · bloqueada' : ''}</small></div><div class="admin-user-actions">${user.blocked_at ? `<button class="button button-small" data-admin-unblock="${user.id}">Desbloquear</button>` : `<button class="button button-small button-quiet" data-admin-block="${user.id}">Bloquear</button>`}<button class="button button-small button-quiet" data-admin-revoke="${user.id}">Revogar sessões</button></div></article>`).join('') || '<p>Nenhuma conta encontrada.</p>'}</div></section><section class="admin-card"><div class="admin-card-heading"><div><small>TRILHA</small><h2>Ações administrativas recentes</h2></div></div><div class="funnel-list">${
      auditResult.actions
        .slice(0, 20)
        .map(
          (action) =>
            `<div><b>${escapeHtml(action.action)}</b><span>${escapeHtml(action.target_id ?? 'sem alvo')} · ${new Date(action.created_at).toLocaleString('pt-BR')}</span></div>`,
        )
        .join('') || '<p>Nenhuma ação registrada.</p>'
    }</div></section>`;
    container
      .querySelector<HTMLFormElement>('#admin-user-search')
      ?.addEventListener('submit', (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        state.adminUserQuery = String(new FormData(form).get('q') ?? '');
        void loadAdminManagement(container, state.adminUserQuery);
      });
    container
      .querySelector<HTMLButtonElement>('[data-admin-clear-search]')
      ?.addEventListener('click', () => {
        state.adminUserQuery = '';
        void loadAdminManagement(container, '');
      });
    container
      .querySelectorAll<HTMLButtonElement>('[data-admin-block], [data-admin-unblock]')
      .forEach((button) =>
        button.addEventListener('click', () => {
          void request('/api/admin/users/block', {
            method: 'POST',
            body: JSON.stringify({
              userId: button.dataset.adminBlock ?? button.dataset.adminUnblock,
              blocked: Boolean(button.dataset.adminBlock),
            }),
          })
            .then(() => renderAdmin())
            .catch((error: Error) => setFeedback(error.message, true));
        }),
      );
    container.querySelectorAll<HTMLButtonElement>('[data-admin-revoke]').forEach((button) =>
      button.addEventListener('click', () => {
        void request('/api/admin/sessions/revoke', {
          method: 'POST',
          body: JSON.stringify({ userId: button.dataset.adminRevoke }),
        })
          .then(() => renderAdmin())
          .catch((error: Error) => setFeedback(error.message, true));
      }),
    );
  } catch (error) {
    container.innerHTML = `<p class="form-note">Não foi possível carregar a gestão administrativa: ${escapeHtml((error as Error).message)}</p>`;
  }
}

function renderLegal(kind: 'terms' | 'privacy') {
  const privacy = kind === 'privacy';
  root.innerHTML = `<div class="legal-page"><header class="topbar"><a class="brand" href="/"><img class="brand-mark-image" src="/brand/cactos-mark-green.png" alt="" aria-hidden="true" /><span>cactos</span></a><a class="link-button" href="/">Voltar à landing</a></header><main class="legal-content"><span class="eyebrow">CACTOS IDE · VERSÃO 2026-10-24</span><h1>${privacy ? 'Política de Privacidade' : 'Termos de Uso'}</h1>${privacy ? '<p>Esta política explica quais dados a Cactos trata para operar a conta, a landing e a IDE. Código-fonte, prompts, chats, nomes de arquivos, comandos, saída de terminal, tokens e chaves SSH não são coletados para analytics.</p><h2>Dados tratados</h2><p>Nome, e-mail, sessões, dispositivos, downloads e eventos mínimos consentidos de saúde e adoção. Tokens de integrações ficam cifrados no backend e não são enviados ao desktop.</p><h2>Direitos e retenção</h2><p>Você pode solicitar acesso, correção ou exclusão dos dados da conta pelos canais de contato. Métricas são agregadas e mantidas pelo período operacional necessário; conteúdo privado permanece no ambiente escolhido por você.</p><h2>Integrações</h2><p>GitHub, Trello, Notion e outros provedores só recebem dados quando você conecta a conta e aciona a função correspondente. A Cactos não captura cookies de outros aplicativos.</p>' : '<p>A Cactos IDE é software gratuito em condições autorizadas, com código-fonte privado e proprietário. Estes termos regem o uso da landing, da conta e dos instaladores.</p><h2>Conta e downloads</h2><p>Você é responsável por manter suas credenciais seguras e por usar os instaladores obtidos por canais autorizados. O login controla o acesso, mas não impede a redistribuição técnica de um instalador já obtido.</p><h2>Ambientes e agentes</h2><p>A IDE executa processos, agentes e comandos no ambiente selecionado pelo usuário. Revise permissões, diffs e destinos antes de confirmar ações sensíveis; não trate resultados de agentes como aprovação humana.</p><h2>Uso aceitável</h2><p>Não use a Cactos para contornar autenticação, capturar credenciais de terceiros ou executar ações sem autorização. Integrações seguem as permissões e os termos de cada provedor.</p>'}<p class="legal-updated">Versão vigente: 2026-10-24 · Contato: ${configuredWhatsAppUrl ? `<a href="${escapeHtml(configuredWhatsAppUrl)}" target="_blank" rel="noreferrer">WhatsApp configurado</a>` : 'canal de contato não configurado neste deploy'}</p></main></div>`;
}

function renderRoute() {
  disposeLandingMotion?.();
  disposeLandingMotion = null;
  if (window.location.pathname.startsWith('/admin')) renderAdmin();
  else if (window.location.pathname === '/verify') renderVerify();
  else if (window.location.pathname === '/reset-password') renderPasswordReset();
  else if (window.location.pathname === '/docs' || window.location.pathname.startsWith('/docs/')) renderDocsRoute(root, renderRoute);
  else if (window.location.pathname === '/terms') renderLegal('terms');
  else if (window.location.pathname === '/privacy') renderLegal('privacy');
  else render();
}

function bindEvents() {
  refreshReleasePanel();
  // O × não é botão de envio: fecha sem validar nem enviar o formulário. Clicar fora do card também fecha.
  const authDialog = document.querySelector<HTMLDialogElement>('#auth-dialog');
  const closeAuth = () => {
    authDialog?.close();
    if (!state.user) savePendingDownload(null);
  };
  authDialog?.querySelector('.dialog-close')?.addEventListener('click', closeAuth);
  authDialog?.addEventListener('click', (event) => {
    if (event.target === authDialog) closeAuth();
  });
  authDialog?.addEventListener('cancel', () => savePendingDownload(null));
  document
    .querySelectorAll<HTMLElement>('[data-action="public-download"]')
    .forEach((element) =>
      element.addEventListener('click', () =>
        document.querySelector('#release-downloads')?.scrollIntoView({ behavior: 'smooth' }),
      ),
    );
  document
    .querySelectorAll<HTMLElement>('[data-action="login"], [data-action="download"]')
    .forEach((element) =>
      element.addEventListener('click', () => {
        if (element.dataset.action === 'download')
          document.querySelector('#release-downloads')?.scrollIntoView({ behavior: 'smooth' });
        else showAuth();
      }),
    );
  document
    .querySelector('[data-action="learn"]')
    ?.addEventListener('click', () =>
      document.querySelector('#produto')?.scrollIntoView({ behavior: 'smooth' }),
    );
  document.querySelector('[data-action="clear-toast"]')?.addEventListener('click', () => {
    state.message = '';
    state.error = '';
    renderRoute();
  });
  document.querySelector('[data-action="load-downloads"]')?.addEventListener('click', () => {
    void loadDownloads();
  });
  document.querySelector('[data-action="logout"]')?.addEventListener('click', () => {
    void request('/api/auth/logout', { method: 'POST', body: '{}' }).then(() => {
      stopSessionHeartbeat();
      state.user = null;
      state.adminOtp = '';
      state.accountMethods = null;
      renderRoute();
    });
  });
  document.querySelector('[data-action="logout-all"]')?.addEventListener('click', () => {
    void request('/api/auth/logout-all', { method: 'POST', body: '{}' })
      .then(() => {
        stopSessionHeartbeat();
        state.user = null;
        state.adminOtp = '';
        state.accountMethods = null;
        renderRoute();
      })
      .catch((error: Error) => setFeedback(error.message, true));
  });
  if (state.user && state.accountMethods === null) void loadAccountMethods();
  document.querySelectorAll<HTMLButtonElement>('[data-link]').forEach((button) =>
    button.addEventListener('click', () => {
      button.disabled = true;
      void request<{ authorizationUrl: string }>('/api/auth/oauth/link/start', {
        method: 'POST',
        body: JSON.stringify({ provider: button.dataset.link }),
      })
        .then((result) => window.location.assign(result.authorizationUrl))
        .catch((error: Error) => {
          button.disabled = false;
          setFeedback(error.message, true);
        });
    }),
  );
  document.querySelectorAll<HTMLButtonElement>('[data-unlink]').forEach((button) =>
    button.addEventListener('click', () => {
      const provider = button.dataset.unlink as 'google' | 'github';
      if (!window.confirm(`Desvincular ${PROVIDER_LABELS[provider]} da sua conta Cactos?`)) return;
      button.disabled = true;
      void request(`/api/auth/identities/${provider}`, { method: 'DELETE' })
        .then(() => {
          state.accountMethods = null;
          setFeedback(`${PROVIDER_LABELS[provider]} desvinculado.`);
        })
        .catch((error: Error) => {
          button.disabled = false;
          setFeedback(error.message, true);
        });
    }),
  );
  bindAuthDialog();
}

/** Alterna os painéis do diálogo (entrar, criar conta, recuperar senha) sem recriar a página. */
function applyAuthMode(form: HTMLFormElement, mode: AuthMode) {
  const baseCopy = AUTH_COPY[mode];
  const copy = authContext === 'download' && mode !== 'recovery'
    ? {
        ...baseCopy,
        title: mode === 'register' ? 'Crie sua conta para baixar' : 'Entre para baixar a Cactos',
        sub: mode === 'register'
          ? 'Crie sua conta gratuita. Depois de confirmar o e-mail e entrar, seu download continuará.'
          : 'O instalador é gratuito. Entre com sua conta Cactos ou crie uma conta para continuar o download.',
      }
    : baseCopy;
  form.dataset.mode = mode;
  form.querySelectorAll<HTMLElement>('[data-auth-only]').forEach((element) => {
    const visible = (element.dataset.authOnly ?? '').split(' ').includes(mode);
    element.toggleAttribute('hidden', !visible);
    // Campos ocultos saem da validação e do envio.
    element
      .querySelectorAll<HTMLInputElement>('input')
      .forEach((input) => (input.disabled = !visible));
  });
  form
    .querySelectorAll<HTMLInputElement>('[name="password"]')
    .forEach(
      (input) => (input.autocomplete = mode === 'register' ? 'new-password' : 'current-password'),
    );
  form
    .querySelectorAll<HTMLInputElement>(
      '[name="termsAccepted"],[name="privacyAccepted"],[name="name"]',
    )
    .forEach((input) => (input.required = mode === 'register'));
  const set = (id: string, text: string) => {
    const el = form.querySelector<HTMLElement>(`#${id}`);
    if (el) el.textContent = text;
  };
  set('auth-title', copy.title);
  set('auth-sub', copy.sub);
  set('auth-submit-label', copy.submit);
  set('auth-divider-label', copy.divider);
  form.querySelectorAll<HTMLElement>('[data-oauth-label]').forEach((label) => {
    label.textContent = `${copy.social} ${PROVIDER_LABELS[label.dataset.oauthLabel as 'google' | 'github']}`;
  });
  form.querySelectorAll<HTMLElement>('[data-auth-tab]').forEach((tab) => {
    const active = tab.dataset.authTab === mode;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  setAuthFeedback(form, '');
}

function setAuthFeedback(
  form: HTMLFormElement,
  message: string,
  tone: 'error' | 'success' = 'error',
) {
  const box = form.querySelector<HTMLElement>('#auth-feedback');
  if (!box) return;
  box.textContent = message;
  box.dataset.tone = tone;
  box.toggleAttribute('hidden', !message);
}

function setAuthBusy(form: HTMLFormElement, busy: boolean, label?: string) {
  form.toggleAttribute('aria-busy', busy);
  form.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    if (button.classList.contains('dialog-close')) return;
    button.disabled = busy;
  });
  const submit = form.querySelector<HTMLElement>('#auth-submit-label');
  if (submit && label) submit.textContent = label;
}

function bindAuthDialog() {
  const form = document.querySelector<HTMLFormElement>('#auth-form');
  if (!form || state.user) return;
  applyAuthMode(form, 'login');
  form
    .querySelectorAll<HTMLButtonElement>('[data-auth-tab]')
    .forEach((tab) =>
      tab.addEventListener('click', () =>
        applyAuthMode(form, tab.dataset.authTab === 'register' ? 'register' : 'login'),
      ),
    );
  form
    .querySelector('[data-action="forgot-password"]')
    ?.addEventListener('click', () => applyAuthMode(form, 'recovery'));
  form
    .querySelector('[data-action="back-to-login"]')
    ?.addEventListener('click', () => applyAuthMode(form, 'login'));

  form.querySelectorAll<HTMLButtonElement>('[data-oauth]').forEach((button) =>
    button.addEventListener('click', () => {
      const provider = button.dataset.oauth as 'google' | 'github';
      const label = button.querySelector<HTMLElement>('[data-oauth-label]');
      const previous = label?.textContent ?? '';
      setAuthFeedback(form, '');
      setAuthBusy(form, true);
      if (label) label.textContent = 'Abrindo o ' + PROVIDER_LABELS[provider] + '…';
      void request<{ authorizationUrl: string }>('/api/auth/oauth', {
        method: 'POST',
        body: JSON.stringify({ provider }),
      })
        .then((result) => window.location.assign(result.authorizationUrl))
        .catch((error: Error) => {
          setAuthBusy(form, false);
          if (label) label.textContent = previous;
          setAuthFeedback(
            form,
            (error as Error & { code?: string }).code === 'oauth_not_configured'
              ? OAUTH_MESSAGES.oauth_not_configured
              : error.message,
          );
        });
    }),
  );

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const mode = (form.dataset.mode ?? 'login') as AuthMode;
    const formData = new FormData(form);
    const data = {
      name: String(formData.get('name') ?? ''),
      email: String(formData.get('email') ?? ''),
      password: String(formData.get('password') ?? ''),
      termsAccepted: formData.get('termsAccepted') === 'on',
      privacyAccepted: formData.get('privacyAccepted') === 'on',
    };
    setAuthFeedback(form, '');
    setAuthBusy(form, true, AUTH_COPY[mode].busy);
    void (async () => {
      if (mode === 'recovery') {
        const result = await request<{ message?: string }>('/api/auth/password-reset/request', {
          method: 'POST',
          body: JSON.stringify({ email: data.email }),
        });
        return {
          recovery:
            result.message ?? 'Se a conta existir, enviaremos as instruções para o seu e-mail.',
        };
      }
      const versions =
        mode === 'register'
          ? await request<{ termsVersion: string; privacyVersion: string }>('/api/legal/versions')
          : null;
      return request<{ user?: User; message?: string; verificationRequired?: boolean }>(
        `/api/auth/${mode === 'register' ? 'register' : 'login'}`,
        {
          method: 'POST',
          body: JSON.stringify(versions ? { ...data, ...versions } : data),
        },
      );
    })()
      .then((result) => {
        setAuthBusy(form, false, AUTH_COPY[mode].submit);
        if ('recovery' in result) return setAuthFeedback(form, result.recovery, 'success');
        if (result.user && !result.verificationRequired) {
          state.user = result.user;
          startSessionHeartbeat();
          form.closest('dialog')?.close();
          renderRoute();
          resumePendingDownload();
          return;
        }
        // Cadastro criado: o e-mail precisa ser confirmado antes do primeiro login.
        applyAuthMode(form, 'login');
        setAuthFeedback(
          form,
          result.message ??
            'Conta criada. Verifique seu e-mail para confirmar o cadastro e depois entre.',
          'success',
        );
      })
      .catch((error: Error) => {
        setAuthBusy(form, false, AUTH_COPY[mode].submit);
        setAuthFeedback(form, error.message);
      });
  });
}

async function loadCurrentUser() {
  const params = new URLSearchParams(window.location.search);
  const oauth = params.get('oauth');
  if (oauth === 'success') state.message = 'Login concluído com sucesso.';
  if (oauth === 'linked') state.message = 'Provedor vinculado à sua conta.';
  if (oauth === 'error')
    state.error =
      OAUTH_MESSAGES[params.get('reason') ?? ''] ??
      'Não foi possível concluir o login. Tente novamente.';
  if (oauth)
    window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`);
  try {
    const result = await request<{ user: User | null }>('/api/auth/me');
    state.user = result.user;
    if (result.user) startSessionHeartbeat();
    else stopSessionHeartbeat();
  } catch {
    state.user = null;
    stopSessionHeartbeat();
  }
  renderRoute();
  if (state.user) resumePendingDownload();
  else if (pendingDownload && oauth) showAuth(true);
}
async function loadDownloads() {
  await loadPublicRelease();
}

renderRoute();
void loadPublicRelease({ fallbackToBeta: true });
void loadPublishedDownloads();
void detectArchitecture().then((architecture) => {
  detectedArchitecture = architecture;
  refreshReleasePanel();
});
window.setInterval(() => {
  if (document.visibilityState === 'visible') {
    void loadPublicRelease();
    void loadPublishedDownloads();
  }
}, 60_000);
void loadCurrentUser();
