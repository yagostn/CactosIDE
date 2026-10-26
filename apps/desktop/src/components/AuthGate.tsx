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
        <img className="cactos-auth-logo" src="/brand/cactos-mark-green.png" alt="Cactos" />
        <span className="settings-eyebrow">CONTA CACTOS</span>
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
        {!register && !recovery && (
          <div className="cactos-auth-oauth">
            <button
              type="button"
              className="secondary-button"
              onClick={() => void oauth('google')}
              disabled={!cactosAuthConfigured}
            >
              Continuar com Google
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => void oauth('github')}
              disabled={!cactosAuthConfigured}
            >
              Continuar com GitHub
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setRecovery(true);
                setError('');
                setNotice('');
              }}
            >
              Esqueci minha senha
            </button>
          </div>
        )}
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

function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="cactos-auth-shell">
      <div className="fr-drag" data-tauri-drag-region />
      <div className="cactos-auth-glow" />
      {children}
    </main>
  );
}
