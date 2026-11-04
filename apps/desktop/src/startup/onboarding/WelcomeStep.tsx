import { useContext, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, Loader2, Lock, Monitor, ShieldCheck, UserRound } from 'lucide-react';
import { CactosAuthContext } from '../../components/AuthGate';
import { cactosAuthConfigured, cactosAuthRequired } from '../../lib/auth-client';
import { LEGAL_LINKS } from '../../lib/app-links';
import { useStartupStore } from '../startup-store';
import { useEnvironment } from './use-environment';

function legalLabel(url: string | null, label: string): ReactNode {
  return url ? <a href={url} target="_blank" rel="noreferrer">{label}</a> : <span>{label} <em className="fr-muted">(documento ainda não publicado)</em></span>;
}

/** Status honesto do ambiente, da conta Cactos e a privacidade com os consentimentos aplicáveis. */
export function WelcomeStep() {
  const user = useContext(CactosAuthContext);
  const consent = useStartupStore((state) => state.onboarding.choices.consentAcceptedAt);
  const updateChoices = useStartupStore((state) => state.updateChoices);
  const { state, retry } = useEnvironment();
  const authEnabled = cactosAuthRequired || cactosAuthConfigured;
  const requiredDocs = [LEGAL_LINKS.terms, LEGAL_LINKS.privacy].filter(Boolean).length;
  const accepted = consent !== null;

  // Um único aceite cobre os documentos publicados; sem nenhum publicado não há o que aceitar (e nada é registrado).
  const setAccepted = (value: boolean) => updateChoices({ consentAcceptedAt: value ? new Date().toISOString() : null });

  return (
    <div className="fr-stack-col">
      <section className="fr-surface" aria-label="Status do ambiente" aria-live="polite">
        <h2 className="fr-h2"><Monitor size={14} aria-hidden /> Seu ambiente</h2>
        {state.status === 'loading' && <p className="fr-muted"><Loader2 size={13} className="fr-spin" aria-hidden /> Detectando o ambiente local…</p>}
        {state.status === 'error' && <p className="fr-error" role="alert"><CircleAlert size={13} aria-hidden /> {state.message} <button type="button" className="fr-link" onClick={retry}>Tentar novamente</button></p>}
        {state.status === 'ready' && (
          <dl className="fr-kv">
            <dt>Sistema operacional</dt><dd><CheckCircle2 size={13} className="fr-ok" aria-hidden /> {state.env.os} · {state.env.architecture}</dd>
            <dt>Shell detectado</dt><dd>{state.env.shell}</dd>
          </dl>
        )}
        <dl className="fr-kv">
          <dt><UserRound size={13} aria-hidden /> Conta Cactos</dt>
          <dd>
            {user ? <><CheckCircle2 size={13} className="fr-ok" aria-hidden /> Conectado como <strong>{user.name || user.email}</strong></>
              : authEnabled ? <><CircleAlert size={13} className="fr-warn" aria-hidden /> Sem sessão ativa</>
              : <>Modo local: este build não usa conta Cactos</>}
          </dd>
        </dl>
      </section>

      <section className="fr-surface" aria-label="Privacidade">
        <h2 className="fr-h2"><ShieldCheck size={14} aria-hidden /> Privacidade e permissões</h2>
        <ul className="fr-checks">
          <li><Lock size={13} aria-hidden /> A detecção é só leitura: nenhum agente é executado e nenhuma conta é acessada nesta etapa.</li>
          <li><Lock size={13} aria-hidden /> Código, prompts, conversas, comandos e chaves não entram em telemetria.</li>
          <li><Lock size={13} aria-hidden /> Integrações externas só recebem dados quando você autoriza uma ação específica.</li>
        </ul>
        {requiredDocs > 0 ? (
          <label className="fr-check">
            <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
            <span>Li e aceito {LEGAL_LINKS.terms ? <>os {legalLabel(LEGAL_LINKS.terms, 'Termos de Uso')}</> : null}{LEGAL_LINKS.terms && LEGAL_LINKS.privacy ? ' e ' : null}{LEGAL_LINKS.privacy ? <>a {legalLabel(LEGAL_LINKS.privacy, 'Política de Privacidade')}</> : null}.</span>
          </label>
        ) : (
          <p className="fr-notice" role="status">
            <CircleAlert size={14} aria-hidden />
            <span>Os Termos de Uso e a Política de Privacidade ainda não têm URL pública neste build. <strong>Pendência de publicação:</strong> nenhum aceite é registrado enquanto os documentos não existirem.</span>
          </p>
        )}
        <small className="fr-muted">O aceite fica salvo apenas neste dispositivo, para permitir retomar a configuração.</small>
      </section>
    </div>
  );
}
