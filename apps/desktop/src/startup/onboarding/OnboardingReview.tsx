import { useContext, useEffect, useState, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, Loader2 } from 'lucide-react';
import { CactosAuthContext } from '../../components/AuthGate';
import { usePreferences } from '../../components/settings/preferences';
import { EDITOR_THEMES } from '../../lib/editor-themes';
import { TERMINAL_THEME_OPTIONS } from '../../lib/terminal-theme';
import { LEGAL_LINKS } from '../../lib/app-links';
import { shellName } from '../personalization/TerminalStep';
import { useGithubConnection } from '../shared/use-github-connection';
import { loadTaskHub, SETUP_PROVIDERS } from '../setup-service';
import { SETUP_STEPS, stepIndex, type SetupStepId } from '../startup-state';
import { useStartupStore } from '../startup-store';
import { useEnvironment } from './use-environment';

const GITHUB_CLI_LABEL = 'Sessão do GitHub CLI';

function Section({ title, step, onEdit, children }: { title: string; step: SetupStepId; onEdit: (step: number) => void; children: ReactNode }) {
  return (
    <section className="fr-sum" aria-label={title}>
      <header><h2 className="fr-h2">{title}</h2><button type="button" className="fr-link" aria-label={`Editar ${title}`} onClick={() => onEdit(stepIndex(step))}>Editar</button></header>
      <dl className="fr-kv">{children}</dl>
    </section>
  );
}

const Item = ({ label, children }: { label: string; children: ReactNode }) => <><dt>{label}</dt><dd>{children}</dd></>;

/** Resumo final: reflete as preferências reais, o que foi detectado e o que ficou pendente. Nada aparece como "conectado" sem validação. */
export function OnboardingReview({ onEdit }: { onEdit: (step: number) => void }) {
  const session = useContext(CactosAuthContext) !== null;
  const { preferences } = usePreferences();
  const choices = useStartupStore((state) => state.onboarding.choices);
  const updateChoices = useStartupStore((state) => state.updateChoices);
  const { state: environment, retry } = useEnvironment();
  const github = useGithubConnection(session).state;
  const [connectedProviders, setConnectedProviders] = useState<string[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!session) { setConnectedProviders([]); return; }
    loadTaskHub(true)
      .then((hub) => !cancelled && setConnectedProviders((hub?.connections ?? []).filter((item) => !item.error && item.status !== 'revoked').map((item) => item.provider)))
      .catch(() => !cancelled && setConnectedProviders(null));
    return () => { cancelled = true; };
  }, [session]);

  const agents = environment.status === 'ready' ? environment.env.agents.filter((agent) => agent.detected) : [];
  const enabled = agents.filter((agent) => agent.status === 'active');
  const waiting = agents.filter((agent) => agent.status !== 'active');
  const editorTheme = preferences.editorTheme === 'auto' ? 'Automático' : (EDITOR_THEMES.find((theme) => theme.id === preferences.editorTheme)?.name ?? preferences.editorTheme);
  const terminalTheme = TERMINAL_THEME_OPTIONS.find((option) => option.id === preferences.terminalTheme)?.label ?? preferences.terminalTheme;
  const wanted = SETUP_PROVIDERS.filter(({ id }) => id !== 'github' && choices.integrations[id] === 'wanted');
  const pendingWanted = wanted.filter(({ id }) => !(connectedProviders ?? []).includes(id));
  const connectedLabels = SETUP_PROVIDERS.filter(({ id }) => id !== 'github' && (connectedProviders ?? []).includes(id)).map((item) => item.label);
  const deferred = choices.deferred.map((id) => SETUP_STEPS.find((step) => step.id === id)?.label).filter(Boolean);
  const legalPending = !LEGAL_LINKS.terms && !LEGAL_LINKS.privacy;

  return (
    <div className="fr-stack-col">
      <div className="fr-sum-grid">
        <Section title="Aparência" step="appearance" onEdit={onEdit}>
          <Item label="Interface">{preferences.followSystem ? 'Segue o sistema' : preferences.theme}</Item>
          <Item label="Editor">{editorTheme}</Item>
          <Item label="Fonte">{preferences.editorFont} · {preferences.editorFontSize} px</Item>
        </Section>
        <Section title="Terminal" step="terminal" onEdit={onEdit}>
          <Item label="Tema">{terminalTheme}</Item>
          <Item label="Fonte">{preferences.terminalFont} · {preferences.terminalFontSize} px</Item>
          <Item label="Shell">{environment.status === 'ready' ? `Shell detectado: ${shellName(environment.env.shell)}` : environment.status === 'loading' ? 'Detectando…' : 'Indisponível'}</Item>
        </Section>
        <Section title="Agentes" step="agents" onEdit={onEdit}>
          <Item label="Disponíveis">{environment.status === 'ready' ? (agents.length ? agents.map((agent) => agent.name).join(', ') : 'Nenhum encontrado') : environment.status === 'loading' ? 'Detectando…' : 'Indisponível'}</Item>
          <Item label="Habilitados">{enabled.length ? enabled.map((agent) => agent.name).join(', ') : 'Nenhum'}</Item>
          <Item label="Pendentes">{waiting.length ? waiting.map((agent) => agent.name).join(', ') : 'Nenhum'}</Item>
        </Section>
        <Section title="Conexões" step="connections" onEdit={onEdit}>
          <Item label="GitHub">
            {github.kind === 'connected' ? <><CheckCircle2 size={13} className="fr-ok" aria-hidden /> Conectado · @{github.login}</>
              : choices.githubIntent === 'existing' ? GITHUB_CLI_LABEL
              : !session ? 'Requer login Cactos' : github.kind === 'unknown' ? 'Verificando…' : 'Não conectado'}
          </Item>
          <Item label="Integrações conectadas">{connectedProviders === null ? 'Não verificado' : connectedLabels.length ? connectedLabels.join(', ') : 'Nenhuma'}</Item>
          <Item label="Integrações pendentes">{pendingWanted.length ? pendingWanted.map((item) => item.label).join(', ') : 'Nenhuma'}</Item>
        </Section>
      </div>

      <section className="fr-surface" aria-label="Status e pendências">
        <h2 className="fr-h2">Status</h2>
        {environment.status === 'loading' && <p className="fr-muted"><Loader2 size={13} className="fr-spin" aria-hidden /> Detectando o ambiente…</p>}
        {environment.status === 'error' && <p className="fr-error" role="alert"><CircleAlert size={13} aria-hidden /> {environment.message} <button type="button" className="fr-link" onClick={retry}>Tentar novamente</button></p>}
        {environment.status === 'ready' && <p className="fr-muted"><CheckCircle2 size={13} className="fr-ok" aria-hidden /> Ambiente detectado: {environment.env.os} · {environment.env.architecture}</p>}
        {(deferred.length > 0 || legalPending) && (
          <ul className="fr-list">
            {deferred.length > 0 && <li>Etapas adiadas: {deferred.join(', ')}. Você pode concluí-las depois em Configurações.</li>}
            {legalPending && <li>Termos de Uso e Política de Privacidade: pendência de publicação (nenhum aceite foi registrado).</li>}
          </ul>
        )}
        <small className="fr-muted">Pendências não impedem o uso.</small>
      </section>
      <label className="fr-check"><input type="checkbox" checked={choices.restoreLastProject} onChange={(event) => updateChoices({ restoreLastProject: event.target.checked })} /><span>Reabrir o projeto mais recente ao iniciar.</span></label>
    </div>
  );
}
