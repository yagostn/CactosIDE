import { useCallback, useContext, useEffect, useState } from 'react';
import { CactosAuthContext } from '../../components/AuthGate';
import { GithubConnectCard } from '../shared/GithubConnectCard';
import { CheckCircle2, CircleAlert, Loader2 } from 'lucide-react';
import { runtimeErrorMessage } from '../../lib/runtime';
import { OwnerAvatar } from '../../components/projects/OwnerAvatar';
import { readGitSetup, readGithubLogin, type SetupGitStatus } from '../setup-service';
import { useStartupStore } from '../startup-store';
import type { GithubIntent } from '../startup-state';

/** Git local ≠ conta GitHub. Nada é clonado, publicado ou escrito na configuração global aqui. */
export function GitHubSetupStep() {
  const intent = useStartupStore((state) => state.onboarding.choices.githubIntent);
  const updateChoices = useStartupStore((state) => state.updateChoices);
  const integrations = useStartupStore((state) => state.onboarding.choices.integrations);
  const [status, setStatus] = useState<SetupGitStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const session = useContext(CactosAuthContext) !== null;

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

  const choose = async (next: Exclude<GithubIntent, null>) => {
    // "Conectar" vira intenção: a autorização OAuth só acontece depois do login Cactos, com consentimento.
    updateChoices({ githubIntent: next, integrations: next === 'connect' ? { ...integrations, github: 'wanted' } : { ...integrations, github: 'skipped' } });
    setLogin(null);
    if (next !== 'existing') return;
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

  const ghReady = status?.ghInstalled && status.ghAuthenticated;
  return (
    <>
      <div className="fr-panel" aria-live="polite">
        <h2>Git neste computador</h2>
        {!status && !error && <p className="fr-muted"><Loader2 size={13} className="fr-spin" aria-hidden /> Verificando Git e GitHub CLI…</p>}
        {error && <p role="alert" className="fr-error">{error} <button type="button" className="fr-link" onClick={() => void load()}>Tentar novamente</button></p>}
        {status && (
          <dl className="fr-kv">
            <dt>Git</dt><dd>{status.gitInstalled ? <><CheckCircle2 size={13} className="fr-ok" aria-hidden /> {status.gitVersion}</> : <><CircleAlert size={13} className="fr-warn" aria-hidden /> Não instalado — instale o Git para clonar e versionar projetos.</>}</dd>
            <dt>Nome do commit</dt><dd>{status.userName ?? <span className="fr-muted">não configurado</span>}</dd>
            <dt>E-mail do commit</dt><dd>{status.userEmail ?? <span className="fr-muted">não configurado</span>}</dd>
            <dt>GitHub CLI</dt><dd>{!status.ghInstalled ? <span className="fr-muted">não instalado</span> : status.ghAuthenticated ? 'instalado, com sessão ativa' : 'instalado, sem login'}</dd>
          </dl>
        )}
        {status && status.gitInstalled && (!status.userName || !status.userEmail) && <p className="fr-muted">A identidade do Git não será alterada automaticamente. Você pode defini-la depois, no painel Git de um projeto.</p>}
      </div>
      <div className="fr-grid fr-grid--3" role="radiogroup" aria-label="Como usar o GitHub">
        <Choice selected={intent === 'connect'} onSelect={() => void choose('connect')} title="Conectar GitHub" text={session ? 'Abre o navegador no GitHub para você autorizar.' : 'Guardamos sua escolha. Após o login Cactos, você autoriza no navegador.'} />
        <Choice selected={intent === 'existing'} disabled={!ghReady || busy} onSelect={() => void choose('existing')} title="Usar configuração existente" text={ghReady ? 'Usa a sessão do GitHub CLI já presente neste computador.' : 'Indisponível: o GitHub CLI não está instalado ou autenticado.'} />
        <Choice selected={intent === 'later'} onSelect={() => void choose('later')} title="Configurar depois" text="Siga sem GitHub. Git local continua funcionando." />
      </div>
      {intent === 'connect' && <GithubConnectCard session={session} />}
      {intent === 'existing' && (
        <div className="fr-panel fr-account" aria-live="polite">
          {busy ? <span className="fr-muted"><Loader2 size={13} className="fr-spin" aria-hidden /> Lendo a conta…</span> : login ? <><OwnerAvatar owner={login} fallbackLabel={login} size={28} /><span>Conta GitHub: <strong>{login}</strong></span></> : <span className="fr-muted">Não foi possível identificar a conta. Verifique com <code>gh auth status</code>.</span>}
        </div>
      )}
    </>
  );
}

function Choice({ selected, disabled, onSelect, title, text }: { selected: boolean; disabled?: boolean; onSelect: () => void; title: string; text: string }) {
  return (
    <button type="button" role="radio" aria-checked={selected} disabled={disabled} className="fr-choice" data-selected={selected || undefined} onClick={onSelect}>
      <strong>{title}</strong><span>{text}</span>
    </button>
  );
}
