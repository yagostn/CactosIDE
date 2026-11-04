import { useCallback, useContext, useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, Loader2, Terminal } from 'lucide-react';
import { CactosAuthContext } from '../../components/AuthGate';
import { OwnerAvatar } from '../../components/projects/OwnerAvatar';
import { runtimeErrorMessage } from '../../lib/runtime';
import { GithubConnectCard } from '../shared/GithubConnectCard';
import { readGitSetup, readGithubLogin, type SetupGitStatus } from '../setup-service';
import { useStartupStore } from '../startup-store';

/**
 * GitHub: a conta autorizada pelo Cactos (OAuth, reutilizando o card real) é independente do Git local e da sessão do
 * GitHub CLI. Nada é clonado, publicado nem escrito na configuração global aqui.
 */
export function GitHubSetupStep() {
  const session = useContext(CactosAuthContext) !== null;
  const intent = useStartupStore((state) => state.onboarding.choices.githubIntent);
  const integrations = useStartupStore((state) => state.onboarding.choices.integrations);
  const updateChoices = useStartupStore((state) => state.updateChoices);
  const [status, setStatus] = useState<SetupGitStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setStatus(null);
    try {
      setStatus(await readGitSetup());
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível verificar o Git.'));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const useCli = async () => {
    updateChoices({ githubIntent: 'existing', integrations: { ...integrations, github: 'skipped' } });
    setBusy(true);
    setError(null);
    try {
      setLogin(await readGithubLogin());
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível ler a conta do GitHub CLI.'));
    } finally {
      setBusy(false);
    }
  };

  const ghReady = Boolean(status?.ghInstalled && status.ghAuthenticated);
  return (
    <div className="fr-stack-col">
      <section className="fr-surface" aria-label="GitHub">
        <h2 className="fr-h2">Conta GitHub</h2>
        <p className="fr-muted">Autoriza o Task Hub (issues e projetos). É uma autorização do GitHub, separada do seu login no Cactos; você pode desconectar quando quiser.</p>
        <GithubConnectCard session={session} />
        <small className="fr-muted">Método: OAuth do GitHub, via sua conta Cactos. Os tokens ficam no servidor do Cactos, nunca neste app.</small>
      </section>
      <section className="fr-surface" aria-label="Git neste computador" aria-live="polite">
        <h2 className="fr-h2">Git neste computador</h2>
        {!status && !error && <p className="fr-muted"><Loader2 size={13} className="fr-spin" aria-hidden /> Verificando Git e GitHub CLI…</p>}
        {error && <p role="alert" className="fr-error">{error} <button type="button" className="fr-link" onClick={() => void load()}>Tentar novamente</button></p>}
        {status && (
          <dl className="fr-kv">
            <dt>Git</dt><dd>{status.gitInstalled ? <><CheckCircle2 size={13} className="fr-ok" aria-hidden /> {status.gitVersion}</> : <><CircleAlert size={13} className="fr-warn" aria-hidden /> Não instalado</>}</dd>
            <dt>Identidade do commit</dt><dd>{status.userName && status.userEmail ? `${status.userName} <${status.userEmail}>` : <span className="fr-muted">não configurada (não será alterada automaticamente)</span>}</dd>
            <dt>GitHub CLI</dt><dd>{!status.ghInstalled ? <span className="fr-muted">não instalado</span> : status.ghAuthenticated ? 'instalado, com sessão ativa' : 'instalado, sem login'}</dd>
          </dl>
        )}
        {ghReady && (
          <div className="fr-inline-actions">
            <button type="button" className="fr-btn fr-btn--ghost" onClick={() => void useCli()} disabled={busy}><Terminal size={13} aria-hidden /> Usar a sessão do GitHub CLI</button>
            {busy && <Loader2 size={13} className="fr-spin" aria-hidden />}
            {intent === 'existing' && login && <span className="fr-pill"><OwnerAvatar owner={login} fallbackLabel={login} size={18} /> {login}</span>}
          </div>
        )}
      </section>
    </div>
  );
}
