import { useEffect, useState, type ReactNode } from 'react';
import { MessageSquare, SquareTerminal } from 'lucide-react';
import { CanvasIcon } from '../../components/shared/CanvasIcon';
import { LEGAL_LINKS } from '../../lib/app-links';
import { scanEnvironment, type EnvironmentSummary } from '../setup-service';
import { useStartupStore } from '../startup-store';

const MODES = [
  { icon: CanvasIcon, name: 'Canvas', text: 'Organize agentes, tarefas e notas numa mesa visual.' },
  { icon: SquareTerminal, name: 'Terminal', text: 'Shell real, local ou via SSH, com abas e temas.' },
  { icon: MessageSquare, name: 'Chat', text: 'Converse com agentes com contexto e permissões claras.' },
];

function legal(url: string | null, label: string): ReactNode {
  return url ? <a href={url} target="_blank" rel="noreferrer">{label}</a> : <span title="URL pública ainda não configurada neste build">{label} <em className="fr-muted">(link não configurado)</em></span>;
}

export function WelcomeStep() {
  const consent = useStartupStore((state) => state.onboarding.choices.consentAcceptedAt);
  const updateChoices = useStartupStore((state) => state.updateChoices);
  const [terms, setTerms] = useState(consent !== null);
  const [privacy, setPrivacy] = useState(consent !== null);
  const [env, setEnv] = useState<EnvironmentSummary | null>(null);
  const [envError, setEnvError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    scanEnvironment().then((value) => !cancelled && setEnv(value)).catch(() => !cancelled && setEnvError(true));
    return () => { cancelled = true; };
  }, []);

  const toggle = (nextTerms: boolean, nextPrivacy: boolean) => {
    setTerms(nextTerms);
    setPrivacy(nextPrivacy);
    updateChoices({ consentAcceptedAt: nextTerms && nextPrivacy ? (consent ?? new Date().toISOString()) : null });
  };

  return (
    <>
      <ul className="fr-grid fr-grid--3" aria-label="Modos de trabalho">
        {MODES.map(({ icon: Icon, name, text }) => (
          <li key={name} className="fr-tile"><Icon size={18} aria-hidden /><strong>{name}</strong><span>{text}</span></li>
        ))}
      </ul>
      <div className="fr-panel" aria-live="polite">
        <h2>Seu ambiente</h2>
        {env ? (
          <dl className="fr-kv">
            <dt>Sistema</dt><dd>{env.os} · {env.architecture}</dd>
            <dt>Shell</dt><dd>{env.shell}</dd>
          </dl>
        ) : envError ? <p className="fr-muted">Não foi possível ler o ambiente agora. Você pode continuar.</p> : <p className="fr-muted">Verificando o ambiente local…</p>}
      </div>
      <div className="fr-panel">
        <h2>Privacidade e permissões</h2>
        <ul className="fr-list">
          <li>A detecção é só leitura: nenhum agente é executado e nenhuma conta é acessada nesta etapa.</li>
          <li>Código, prompts, chats, comandos e chaves não entram em telemetria.</li>
          <li>Integrações externas só recebem dados quando você autoriza uma ação específica.</li>
        </ul>
        <label className="fr-check"><input type="checkbox" checked={terms} onChange={(event) => toggle(event.target.checked, privacy)} /><span>Li e aceito os {legal(LEGAL_LINKS.terms, 'Termos de Uso')}.</span></label>
        <label className="fr-check"><input type="checkbox" checked={privacy} onChange={(event) => toggle(terms, event.target.checked)} /><span>Li e aceito a {legal(LEGAL_LINKS.privacy, 'Política de Privacidade')}.</span></label>
        {!LEGAL_LINKS.terms && !LEGAL_LINKS.privacy && <small className="fr-muted" role="status">Os documentos públicos ainda não têm URL configurada neste build; o aceite continua sendo registrado apenas neste dispositivo.</small>}
        <small className="fr-muted">Os aceites ficam salvos neste dispositivo para permitir retomar o assistente.</small>
      </div>
    </>
  );
}
