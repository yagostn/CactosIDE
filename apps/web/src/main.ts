import './styles.css';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CactosNavbar } from '@/components/ui/navbar';
import { CactosShaderHero } from '@/components/ui/shader-hero';
import { WorkflowShowcase } from '@/components/ui/workflow-showcase';
import { CactosModesShowcase } from '@/components/ui/cactos-modes';
import FinalCtaBanner from '@/components/ui/final-cta-banner';
import { Faq } from '@/components/ui/faq';
import { detectOS, detectArchitecture } from '@/lib/detect-os';

type User = { id: string; name: string; email: string; role: string; emailVerified: boolean };
type Artifact = {
  platform: string;
  arch: string;
  kind: string | null;
  sha256: string;
  size: number | null;
};
type PublicRelease = {
  channel: 'alpha' | 'stable';
  version: string;
  publishedAt: string;
  notes: string;
  artifacts: Array<Artifact & { url: string; version: string }>;
};
let selectedReleaseChannel: 'alpha' | 'stable' = 'stable';
let publicRelease: PublicRelease | null = null;
let publicReleaseStatus: 'loading' | 'ready' | 'unavailable' = 'loading';
let detectedArchitecture: 'arm64' | 'x64' | null = null;

const apiBase = (import.meta.env.VITE_CACTOS_API_URL ?? '').replace(/\/$/, '');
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
  return `<div class="auth-brand"><img class="brand-mark-image" src="/brand/cactos-mark-green.png" alt="" aria-hidden="true" /><span>cactos</span></div>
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

function detectedPlatform(): 'macos' | 'windows' | 'linux' {
  const os = detectOS();
  if (os === 'Windows') return 'windows';
  if (os === 'Linux') return 'linux';
  return 'macos';
}

function render() {
  const userOS = detectOS();
  const platform = detectedPlatform();
  const configuredApi = Boolean(apiBase);

  const platformsList = [
    {
      id: 'macos',
      name: 'macOS',
      title: 'Baixar para macOS',
      desc: 'Apple Silicon e Intel · macOS 12+',
      tag: '.dmg',
      icon: `<svg class="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 4.22c.62-.75 1.04-1.8 1.01-2.85-.92.04-2.02.62-2.66 1.37-.56.65-1.06 1.71-1 2.76 1.04.08 2.07-.53 2.65-1.28z"/></svg>`,
      isDetected: userOS === 'macOS',
    },
    {
      id: 'windows',
      name: 'Windows',
      title: 'Baixar para Windows',
      desc: 'Windows 10 e 11 (64-bit) · Instalador x64',
      tag: '.exe',
      icon: `<svg class="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M0 3.449L9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-12.9-1.801"/></svg>`,
      isDetected: userOS === 'Windows',
    },
    {
      id: 'linux',
      name: 'Linux',
      title: 'Baixar para Linux',
      desc: 'Ubuntu, Debian, Fedora e Arch · x86_64 e arm64',
      tag: '.AppImage',
      icon: `<svg class="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M12.001 0c-3.153 0-5.461 2.493-5.461 5.82 0 1.905.783 3.812 1.441 5.437.288.711.539 1.353.643 1.836-1.258.428-2.571 1.201-3.418 2.378-1.07 1.488-1.256 3.398-.52 5.068.743 1.684 2.348 2.825 4.195 3.072 1.037.139 2.115.105 3.12-.047 1.005.152 2.083.186 3.12.047 1.847-.247 3.452-1.388 4.195-3.072.736-1.67.55-3.58-.52-5.068-.847-1.177-2.16-1.95-3.418-2.378.104-.483.355-1.125.643-1.836.658-1.625 1.441-3.532 1.441-5.437C17.462 2.493 15.154 0 12.001 0zm-.001 1.5c2.316 0 3.961 1.804 3.961 4.32 0 1.637-.732 3.414-1.365 4.979-.313.774-.613 1.543-.762 2.234a.75.75 0 0 1-.728.592.75.75 0 0 1-.728-.592c-.149-.691-.449-1.46-.762-2.234-.633-1.565-1.365-3.342-1.365-4.979C8.04 3.304 9.685 1.5 12 1.5z"/></svg>`,
      isDetected: userOS === 'Linux',
    },
  ];

  // O sistema detectado da pessoa vem em PRIMEIRO lugar no topo!
  const sortedPlatforms = [...platformsList].sort(
    (a, b) => (b.isDetected ? 1 : 0) - (a.isDetected ? 1 : 0),
  );

  root.innerHTML = `
    <div class="site-shell">
      <div id="navbar-mount"></div>

      <main>
        <section id="inicio">
          <div id="hero-mount"></div>
        </section>

        <section class="section" id="workflow-mount"></section>

        <section class="section" id="produto"><div id="modes-mount"></div></section>

        <section class="section workflow-section" id="como-funciona"><div class="workflow-copy"><span class="eyebrow">FLUXO DE TRABALHO</span><h2>Da ideia ao diff.<br /><em>Com rastreabilidade.</em></h2><p>Você define o fluxo. A Cactos valida capacidades reais, protege arquivos concorrentes e pausa quando uma decisão precisa ser sua.</p><button class="button button-dark" data-action="download">Começar com a Cactos <span>→</span></button></div><div class="workflow-list"><div><span>01</span><b>Defina o objetivo</b><small>Projeto, workspace, contexto e critério de sucesso.</small></div><div><span>02</span><b>Escolha os agentes</b><small>Apenas CLIs detectados e habilitados por você.</small></div><div><span>03</span><b>Revise o resultado</b><small>Diffs, artefatos, aprovações e histórico local.</small></div></div></section>

        <section class="section privacy-section download-platforms-section" id="plataformas">
          <div>
            <span class="eyebrow">INSTALADORES AUTORIZADOS · DESKTOP</span>
            <h2>Disponível para<br /><em>o seu sistema.</em></h2>
            <p>Construída para alta performance nativa com acesso total ao hardware, PTY local sem emulação e zero latência. Baixe a versão para a sua máquina:</p>
          </div>
          <div class="platform-downloads-grid">
            ${sortedPlatforms
              .map(
                (p) => `
              <button class="platform-download-card ${p.isDetected ? 'is-detected' : ''}" data-action="public-download" type="button">
                <div class="platform-card-left">
                  <div class="platform-card-icon">${p.icon}</div>
                  <div class="platform-card-text">
                    <b>${p.title}</b>
                    <small>${p.desc}</small>
                  </div>
                </div>
                <div class="platform-card-right">
                  ${p.isDetected ? '<span class="platform-badge-active">Seu Sistema</span>' : `<span class="platform-badge-tag">${p.tag}</span>`}
                  <span class="platform-card-arrow">↓</span>
                </div>
              </button>
            `,
              )
              .join('')}
          </div>
          <div class="public-release-panel" id="release-downloads" aria-live="polite">${renderPublicRelease()}</div>
        </section>

        <div id="faq-mount"></div>

        <div id="cta-mount"></div>
      </main>
      <footer class="footer"><span class="brand"><img class="brand-mark-image" src="/brand/cactos-mark-green.png" alt="" aria-hidden="true" /><span>cactos</span></span><span>© 2026 Cactos IDE · Software proprietário</span><span><a href="/privacy">Privacidade</a> · <a href="/terms">Termos</a> · ${configuredWhatsAppUrl ? `<a href="${escapeHtml(configuredWhatsAppUrl)}" target="_blank" rel="noreferrer">WhatsApp</a>` : '<span title="Configure VITE_CACTOS_WHATSAPP_URL no deploy da landing">WhatsApp não configurado</span>'}</span></footer>
    </div>
    ${state.message || state.error ? `<div class="toast ${state.error ? 'toast-error' : ''}" role="status">${escapeHtml(state.error || state.message)}<button data-action="clear-toast" aria-label="Fechar">×</button></div>` : ''}
    <dialog id="auth-dialog"><form method="dialog" class="auth-card" id="auth-form" data-mode="login"><button class="dialog-close" value="cancel" aria-label="Fechar">×</button>${state.user ? `<span class="eyebrow">CONTA CACTOS</span><h2>Sua conta</h2><p>Você está conectado como <strong>${escapeHtml(state.user.email)}</strong>.</p>${accountMethodsHtml()}<button class="button button-quiet" type="button" data-action="logout-all">Sair de todos os dispositivos</button><button class="button button-dark" data-action="logout">Sair</button>` : authDialogGuestHtml()}</form></dialog>
  `;
  bindEvents();
  mountReactSections();
}

let navbarRoot: Root | null = null;
let heroRoot: Root | null = null;
let workflowRoot: Root | null = null;
let modesRoot: Root | null = null;
let faqRoot: Root | null = null;
let ctaRoot: Root | null = null;

function mountReactSections() {
  const navbarEl = document.querySelector<HTMLDivElement>('#navbar-mount');
  if (navbarEl) {
    if (navbarRoot) {
      try {
        navbarRoot.unmount();
      } catch {
        // Ignora erro se já desmontado
      }
    }
    navbarRoot = createRoot(navbarEl);
    navbarRoot.render(
      React.createElement(CactosNavbar, {
        onLogin: () => showAuth(),
        onDownload: () => document.querySelector('#release-downloads')?.scrollIntoView({ behavior: 'smooth' }),
      }),
    );
  }

  const mountEl = document.querySelector<HTMLDivElement>('#hero-mount');
  if (mountEl) {
    if (heroRoot) {
      try {
        heroRoot.unmount();
      } catch {
        // Ignora erro se já desmontado
      }
    }
    heroRoot = createRoot(mountEl);
    heroRoot.render(
      React.createElement(CactosShaderHero, {
        onDownload: () => document.querySelector('#release-downloads')?.scrollIntoView({ behavior: 'smooth' }),
        onLearn: () => {
          document.querySelector('#produto')?.scrollIntoView({ behavior: 'smooth' });
        },
      }),
    );
  }

  const workflowEl = document.querySelector<HTMLDivElement>('#workflow-mount');
  if (workflowEl) {
    if (workflowRoot) {
      try {
        workflowRoot.unmount();
      } catch {
        // Ignora erro se já desmontado
      }
    }
    workflowRoot = createRoot(workflowEl);
    workflowRoot.render(React.createElement(WorkflowShowcase));
  }

  const modesEl = document.querySelector<HTMLDivElement>('#modes-mount');
  if (modesEl) {
    if (modesRoot) {
      try {
        modesRoot.unmount();
      } catch {
        // Ignora erro se já desmontado
      }
    }
    modesRoot = createRoot(modesEl);
    modesRoot.render(React.createElement(CactosModesShowcase));
  }

  const faqEl = document.querySelector<HTMLDivElement>('#faq-mount');
  if (faqEl) {
    if (faqRoot) {
      try {
        faqRoot.unmount();
      } catch {
        // Ignora erro se já desmontado
      }
    }
    faqRoot = createRoot(faqEl);
    faqRoot.render(
      React.createElement(Faq, {
        id: 'faq',
      }),
    );
  }

  const ctaEl = document.querySelector<HTMLDivElement>('#cta-mount');
  if (ctaEl) {
    if (ctaRoot) {
      try {
        ctaRoot.unmount();
      } catch {
        // Ignora erro se já desmontado
      }
    }
    ctaRoot = createRoot(ctaEl);
    ctaRoot.render(
      React.createElement(FinalCtaBanner, {
        eyebrow: state.user
          ? `SESSÃO ATIVA · ${state.user.name.toUpperCase()}`
          : 'DOWNLOADS · VERSÃO DESKTOP',
        heading: 'Pronto para abrir um novo workspace?',
        headingEmphasis: 'Com clareza visual.',
        body: 'Escolha o canal e o instalador para o seu sistema na seção de downloads.',
        primaryLabel: 'Ver instaladores',
        onPrimaryClick: () => document.querySelector('#release-downloads')?.scrollIntoView({ behavior: 'smooth' }),
        secondaryLabel: 'Conhecer a documentação',
        secondaryHref: '/docs',
        artifacts: [],
        onArtifactDownload: () => undefined,
      }),
    );
  }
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
  const channelButtons = `<div class="release-channels" role="group" aria-label="Canal de distribuição"><button type="button" data-release-channel="stable" aria-pressed="${selectedReleaseChannel === 'stable'}">Stable</button><button type="button" data-release-channel="alpha" aria-pressed="${selectedReleaseChannel === 'alpha'}">Alpha</button></div>`;
  if (publicReleaseStatus === 'loading') return `${channelButtons}<p>Consultando releases…</p>`;
  if (!publicRelease || publicReleaseStatus === 'unavailable')
    return `${channelButtons}<p>Nenhum instalador completo disponível no canal ${selectedReleaseChannel}. Tente novamente mais tarde.</p><button type="button" data-retry-release>Atualizar lista</button>`;
  const labels: Record<string, string> = {
    'macos:arm64': 'macOS Apple Silicon',
    'macos:x64': 'macOS Intel',
    'windows:x64': 'Windows x64',
    'linux:x64': 'Linux x64',
  };
  const detected = detectedPlatform();
  const sorted = [...publicRelease.artifacts].sort((a, b) =>
    Number(b.platform === detected) - Number(a.platform === detected) || Number(b.arch === detectedArchitecture) - Number(a.arch === detectedArchitecture),
  );
  const links = sorted.map((artifact) => {
    const label = labels[`${artifact.platform}:${artifact.arch}`] ?? `${artifact.platform} ${artifact.arch}`;
    const recommended = artifact.platform === detected && detectedArchitecture === artifact.arch ? ' · Recomendado' : '';
    return `<a href="${escapeHtml(artifact.url)}" rel="noopener noreferrer" download>${escapeHtml(label)}${recommended} <span>↓</span></a>`;
  }).join('');
  return `${channelButtons}<p><strong>Versão ${escapeHtml(publicRelease.version)}</strong> · Publicada em ${new Date(publicRelease.publishedAt).toLocaleDateString('pt-BR')}</p><div class="release-download-grid">${links}</div><details><summary>Notas da versão</summary><p>${escapeHtml(publicRelease.notes || 'Sem notas publicadas.')}</p></details><p class="release-arch-hint">No macOS, escolha Apple Silicon para chips M1 ou posteriores; escolha Intel para processadores Intel.</p>`;
}

function refreshReleasePanel(): void {
  const panel = document.querySelector<HTMLElement>('#release-downloads');
  if (!panel) return;
  panel.innerHTML = renderPublicRelease();
  panel.querySelectorAll<HTMLButtonElement>('[data-release-channel]').forEach((button) =>
    button.addEventListener('click', () => {
      const channel = button.dataset.releaseChannel;
      if (channel !== 'alpha' && channel !== 'stable') return;
      selectedReleaseChannel = channel;
      void loadPublicRelease();
    }),
  );
  panel
    .querySelector<HTMLButtonElement>('[data-retry-release]')
    ?.addEventListener('click', () => void loadPublicRelease());
}

async function loadPublicRelease(): Promise<void> {
  const channel = selectedReleaseChannel;
  publicReleaseStatus = 'loading';
  refreshReleasePanel();
  try {
    const result = await request<PublicRelease>(`/api/releases/${channel}`);
    if (channel !== selectedReleaseChannel) return;
    publicRelease = result;
    publicReleaseStatus = 'ready';
  } catch {
    if (channel !== selectedReleaseChannel) return;
    publicRelease = null;
    publicReleaseStatus = 'unavailable';
  }
  refreshReleasePanel();
}
function showAuth() {
  const dialog = document.querySelector<HTMLDialogElement>('#auth-dialog');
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

function renderDocs() {
  root.innerHTML = `<div class="legal-page"><header class="topbar"><a class="brand" href="/"><img class="brand-mark-image" src="/brand/cactos-mark-green.png" alt="" aria-hidden="true" /><span>cactos</span></a><a class="link-button" href="/">Voltar à landing</a></header><main class="legal-content"><span class="eyebrow">CACTOS IDE · DOCUMENTAÇÃO</span><h1>Trabalhe no ambiente certo</h1><p>A Cactos IDE é uma aplicação desktop local-first. Projetos, arquivos, sessões de terminal e histórico de agentes permanecem no ambiente escolhido, salvo quando você aciona uma integração específica.</p><h2>Canvas, Terminal e Chat</h2><p>O Canvas organiza etapas e dependências; o Terminal usa PTY real local ou SSH; o Chat inicia CLIs detectados com as permissões escolhidas. Trocar de modo preserva o contexto do projeto e as sessões enquanto o processo existir.</p><h2>Agentes e compatibilidade</h2><p>Codex CLI, Claude Code e Gemini CLI possuem adapters testados no runtime. OpenCode, GitHub Copilot CLI, Cursor Agent e Kiro podem ser detectados, mas continuam sem execução automatizada até que um protocolo oficial seja validado. A presença de um executável não comprova autenticação.</p><h2>Ambientes e Remote SSH</h2><p>Em Configurações → Ambiente &amp; Ferramentas, a IDE detecta runtimes, SDKs, shells, manifestos e servidores LSP/DAP sem instalar nada. O Remote SSH executa o shell, Git, agentes e detecção no host remoto; o caminho e o host aparecem no contexto antes de executar ações.</p><h2>Permissões e privacidade</h2><p>Escrita, comandos sensíveis, publicação externa e ações de agentes exigem escopo ou confirmação conforme a política do projeto. A telemetria consentida mede somente adoção e saúde; código-fonte, prompts, chats, comandos, saída de terminal, tokens e chaves SSH não são analytics.</p><p><a class="button button-dark" href="/terms">Ler os Termos</a> <a class="button button-quiet" href="/privacy">Ler a Política de Privacidade</a></p></main></div>`;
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

/**
 * Desmonta as ilhas React ANTES de qualquer re-render que troque `root.innerHTML`. Desmontar depois (com os nós já
 * removidos) faz o React lançar `removeChild` não capturável a cada login/logout/aviso.
 */
function unmountReactSections() {
  for (const island of [navbarRoot, heroRoot, workflowRoot, modesRoot, faqRoot, ctaRoot]) {
    try {
      island?.unmount();
    } catch {
      // já desmontada
    }
  }
  navbarRoot = heroRoot = workflowRoot = modesRoot = faqRoot = ctaRoot = null;
}

function renderRoute() {
  unmountReactSections();
  if (window.location.pathname.startsWith('/admin')) renderAdmin();
  else if (window.location.pathname === '/verify') renderVerify();
  else if (window.location.pathname === '/reset-password') renderPasswordReset();
  else if (window.location.pathname === '/docs') renderDocs();
  else if (window.location.pathname === '/terms') renderLegal('terms');
  else if (window.location.pathname === '/privacy') renderLegal('privacy');
  else render();
}

function bindEvents() {
  refreshReleasePanel();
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
  document.querySelectorAll<HTMLButtonElement>('[data-platform]').forEach((element) =>
    element.addEventListener('click', () => {
      void request<{ downloadUrl: string }>('/api/downloads/grant', {
        method: 'POST',
        body: JSON.stringify({ platform: element.dataset.platform, arch: element.dataset.arch }),
      })
        .then((result) => {
          window.location.href = apiUrl(result.downloadUrl);
        })
        .catch((error: Error) => setFeedback(error.message, true));
    }),
  );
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
  const copy = AUTH_COPY[mode];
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
          return renderRoute();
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
}
async function loadDownloads() {
  await loadPublicRelease();
}

renderRoute();
void loadPublicRelease();
void detectArchitecture().then((architecture) => {
  detectedArchitecture = architecture;
  refreshReleasePanel();
});
window.setInterval(() => {
  if (document.visibilityState === 'visible') void loadPublicRelease();
}, 60_000);
void loadCurrentUser();
