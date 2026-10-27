import { createContext, useCallback, useEffect, useState, type ReactNode } from 'react';
import { LogIn, ShieldCheck } from 'lucide-react';
import {
  cactosApiUrl,
  cactosAuthConfigured,
  cactosAuthRequired,
  cactosSessionPersistenceWarning,
  currentCactosUser,
  heartbeatCactos,
  loginCactos,
  logoutCactos,
  recordCactosEvent,
  registerCactos,
  requestPasswordResetCactos,
  resendVerificationCactos,
  startDesktopOAuth,
  type CactosTelemetryEvent,
  type CactosUser,
} from '../lib/auth-client';
import { StartupSplash } from '../startup/StartupSplash';
import { isTelemetryConsentEnabled } from '../lib/preferences-storage';

const pendingTelemetryKeys = new Set<string>();

export const CactosAuthContext = createContext<CactosUser | null>(null);

async function recordLifecycleEvent(
  userId: string,
  eventType: CactosTelemetryEvent,
  cadence: 'once' | 'daily',
) {
  if (!isTelemetryConsentEnabled()) return;
  const period = cadence === 'daily' ? new Date().toISOString().slice(0, 10) : 'once';
  const storageKey = `cactos-ide.telemetry.${eventType}.${userId}.${period}`;
  if (localStorage.getItem(storageKey) || pendingTelemetryKeys.has(storageKey)) return;
  pendingTelemetryKeys.add(storageKey);
  try {
    if (await recordCactosEvent(eventType))
      localStorage.setItem(storageKey, new Date().toISOString());
  } finally {
    pendingTelemetryKeys.delete(storageKey);
  }
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CactosUser | null>(null);
  const [loading, setLoading] = useState(cactosAuthRequired || cactosAuthConfigured);
  const [register, setRegister] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [sessionWarning, setSessionWarning] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    if (!cactosAuthRequired && !cactosAuthConfigured) return;
    setLoading(true);
    setError('');
    try {
      const currentUser = await currentCactosUser();
      setUser(currentUser);
      setSessionWarning(currentUser ? cactosSessionPersistenceWarning() : null);
    } catch (caught: unknown) {
      if (cactosAuthRequired)
        setError(caught instanceof Error ? caught.message : 'API Cactos indisponível.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void loadSession();
  }, [loadSession]);
  useEffect(() => {
    if (!user) return;
    const beat = () => {
      void heartbeatCactos().catch(() => undefined);
    };
    beat();
    const timer = window.setInterval(beat, 2 * 60_000);
    return () => window.clearInterval(timer);
  }, [user]);
  useEffect(() => {
    if (!user) return;
    const recordLifecycle = () => {
      void recordLifecycleEvent(user.id, 'app.first_open', 'once');
      void recordLifecycleEvent(user.id, 'usage.active', 'daily');
    };
    const onboardingCompleted = () => {
      void recordLifecycleEvent(user.id, 'onboarding.completed', 'once');
    };
    recordLifecycle();
    window.addEventListener('cactos-ide:preferences', recordLifecycle);
    window.addEventListener('cactos-ide:onboarding-completed', onboardingCompleted);
    return () => {
      window.removeEventListener('cactos-ide:preferences', recordLifecycle);
      window.removeEventListener('cactos-ide:onboarding-completed', onboardingCompleted);
    };
  }, [user]);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    setError('');
    setNotice('');
    try {
      if (recovery) {
        setNotice(await requestPasswordResetCactos(email));
        setRecovery(false);
        return;
      }
      if (register) {
        setVerificationEmail(email);
        setNotice(
          await registerCactos(
            String(form.get('name') ?? ''),
            email,
            String(form.get('password') ?? ''),
            termsAccepted,
            privacyAccepted,
          ),
        );
      } else {
        const currentUser = await loginCactos(email, String(form.get('password') ?? ''));
        setUser(currentUser);
        setSessionWarning(cactosSessionPersistenceWarning());
      }
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível autenticar.');
    }
  };
  const oauth = async (provider: 'google' | 'github') => {
    setError('');
    setNotice('');
    try {
      const currentUser = await startDesktopOAuth(provider);
      setUser(currentUser);
      setSessionWarning(cactosSessionPersistenceWarning());
    } catch (caught: unknown) {
      setError(
        caught instanceof Error ? caught.message : 'Não foi possível concluir o login externo.',
      );
    }
  };
  if (!cactosAuthRequired && !cactosAuthConfigured)
    return <CactosAuthContext.Provider value={null}>{children}</CactosAuthContext.Provider>;
  if (loading)
    return <StartupSplash label="Validando a sessão Cactos…" />;
  if (user)
    return (
      <CactosAuthContext.Provider value={user}>
        <div className="cactos-auth-session">
          <ShieldCheck className="size-3.5" />
          <span>{user.name}</span>
          {sessionWarning && (
            <span
              className="cactos-auth-session-warning"
              role="status"
              title={sessionWarning}
            >
              Sessão temporária
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              void logoutCactos()
                .catch((caught: unknown) => {
                  setError(
                    caught instanceof Error
                      ? `Sessão local removida, mas o servidor não confirmou a saída: ${caught.message}`
                      : 'Sessão local removida, mas o servidor não confirmou a saída.',
                  );
                })
                .finally(() => {
                  setUser(null);
                  setSessionWarning(null);
                });
            }}
          >
            Sair
          </button>
        </div>
        {error && <p className="cactos-auth-session-error" role="alert">{error}</p>}
        {children}
      </CactosAuthContext.Provider>
    );
  return (
    <AuthShell>
      <form className="cactos-auth-card" onSubmit={(event) => void submit(event)}>
        <img className="cactos-auth-logo" src="/brand/cactos-wordmark-green.png" alt="Cactos IDE" />
        <h1>
          {recovery
            ? 'Recupere seu acesso'
            : register
              ? 'Crie seu acesso'
              : 'Entre para usar a IDE'}
        </h1>
        <p>
          {recovery
            ? 'Enviaremos instruções somente se a conta existir e a entrega de e-mail estiver configurada.'
            : cactosAuthConfigured
              ? 'A mesma identidade protege a landing e a aplicação desktop.'
              : 'O build exige autenticação, mas a URL da API não foi configurada.'}
        </p>
        {!register && !recovery && (
          <>
            <div className="cactos-auth-oauth">
              <button
                type="button"
                className="secondary-button"
                onClick={() => void oauth('google')}
                disabled={!cactosAuthConfigured}
              >
                <GoogleMark />
                Continuar com Google
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void oauth('github')}
                disabled={!cactosAuthConfigured}
              >
                <GithubMark />
                Continuar com GitHub
              </button>
            </div>
            <div className="cactos-auth-divider" role="separator"><span>ou entre com e-mail</span></div>
          </>
        )}
        {register && (
          <label>
            Nome
            <input name="name" autoComplete="name" required />
          </label>
        )}
        <label>
          E-mail
          <input name="email" type="email" autoComplete="email" required />
        </label>
        {!recovery && (
          <div className="cactos-auth-field">
            <label>
              Senha
              <input
                name="password"
                type="password"
                minLength={8}
                autoComplete={register ? 'new-password' : 'current-password'}
                required
              />
            </label>
            {!register && (
              <button
                type="button"
                className="cactos-auth-link"
                onClick={() => {
                  setRecovery(true);
                  setError('');
                  setNotice('');
                }}
              >
                Esqueci minha senha
              </button>
            )}
          </div>
        )}
        {register && (
          <>
            <label className="cactos-consent">
              <input
                type="checkbox"
                checked={termsAccepted}
                onChange={(event) => setTermsAccepted(event.target.checked)}
              />
              <span>
                Aceito os{' '}
                <a href="/terms" target="_blank" rel="noreferrer">
                  Termos de Uso
                </a>
                .
              </span>
            </label>
            <label className="cactos-consent">
              <input
                type="checkbox"
                checked={privacyAccepted}
                onChange={(event) => setPrivacyAccepted(event.target.checked)}
              />
              <span>
                Aceito a{' '}
                <a href="/privacy" target="_blank" rel="noreferrer">
                  Política de Privacidade
                </a>
                .
              </span>
            </label>
          </>
        )}
        {error && (
          <div className="cactos-auth-error">
            {error}
            <button type="button" className="secondary-button" onClick={() => void loadSession()}>
              Tentar novamente
            </button>
          </div>
        )}
        {notice && <div className="cactos-auth-notice">{notice}</div>}
        {verificationEmail && register && (
          <div className="cactos-auth-notice">
            <button
              type="button"
              className="secondary-button"
              onClick={() =>
                void resendVerificationCactos(verificationEmail)
                  .then(setNotice)
                  .catch((caught: unknown) =>
                    setError(
                      caught instanceof Error
                        ? caught.message
                        : 'Não foi possível reenviar a verificação.',
                    ),
                  )
              }
            >
              Reenviar verificação
            </button>
          </div>
        )}
        <button
          className="primary-button"
          disabled={!cactosAuthConfigured || (register && (!termsAccepted || !privacyAccepted))}
        >
          <LogIn size={14} />
          {recovery ? 'Enviar instruções' : register ? 'Criar conta' : 'Entrar'}
        </button>
        {!recovery && (
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setRegister((current) => !current);
              setRecovery(false);
              setVerificationEmail('');
              setTermsAccepted(false);
              setPrivacyAccepted(false);
              setError('');
              setNotice('');
            }}
          >
            {register ? 'Já tenho uma conta' : 'Criar conta Cactos'}
          </button>
        )}
        {recovery && (
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setRecovery(false);
              setError('');
              setNotice('');
            }}
          >
            Voltar para entrar
          </button>
        )}
        <small className="cactos-auth-legal">
          Ao continuar você concorda com os <a href="/terms" target="_blank" rel="noreferrer">Termos de Uso</a> e a{' '}
          <a href="/privacy" target="_blank" rel="noreferrer">Política de Privacidade</a>.
        </small>
        {cactosAuthConfigured && <small>API: {cactosApiUrl}</small>}
      </form>
    </AuthShell>
  );
}

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
      <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.8 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

function GithubMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="cactos-auth-shell">
      <div className="fr-drag" data-tauri-drag-region />
      <div className="cactos-auth-glow" />
      {children}
    </main>
  );
}
