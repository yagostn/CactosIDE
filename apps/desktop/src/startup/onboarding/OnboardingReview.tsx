import { useEffect, useState } from 'react';
import { scanEnvironment, readSshHosts, SETUP_PROVIDERS, type EnvironmentSummary } from '../setup-service';
import { useStartupStore } from '../startup-store';

const GITHUB_LABEL = { connect: 'Conectar após o login', existing: 'Usar sessão do GitHub CLI', later: 'Configurar depois' } as const;

export function OnboardingReview({ onEdit }: { onEdit: (step: number) => void }) {
  const choices = useStartupStore((state) => state.onboarding.choices);
  const updateChoices = useStartupStore((state) => state.updateChoices);
  const [env, setEnv] = useState<EnvironmentSummary | null>(null);
  const [hostName, setHostName] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    scanEnvironment().then((value) => !cancelled && setEnv(value)).catch(() => undefined);
    readSshHosts().then((hosts) => !cancelled && setHostName(hosts.find((host) => host.id === choices.host)?.name ?? null)).catch(() => undefined);
    return () => { cancelled = true; };
  }, [choices.host]);

  const enabled = env?.agents.filter((agent) => agent.status === 'active') ?? [];
  const wanted = SETUP_PROVIDERS.filter(({ id }) => choices.integrations[id] === 'wanted');
  const pending: string[] = [];
  if (env && enabled.length === 0) pending.push('Nenhum agente habilitado ainda.');
  if (choices.githubIntent === null) pending.push('GitHub não configurado.');
  if (choices.githubIntent === 'connect') pending.push('GitHub será autorizado após o login.');
  for (const { id, label } of wanted) if (id !== 'github') pending.push(`${label} será autorizado após o login.`);

  const rows: Array<{ label: string; step: number; value: string }> = [
    { label: 'Ambiente', step: 0, value: env ? `${env.os} · ${env.shell}` : 'Verificando…' },
    { label: 'Agentes habilitados', step: 1, value: env ? (enabled.length ? enabled.map((agent) => agent.name).join(', ') : 'Nenhum') : 'Verificando…' },
    { label: 'GitHub', step: 2, value: choices.githubIntent ? GITHUB_LABEL[choices.githubIntent] : 'Não definido' },
    { label: 'Integrações desejadas', step: 3, value: wanted.length ? wanted.map((item) => item.label).join(', ') : 'Nenhuma' },
    { label: 'Host padrão', step: 3, value: choices.host === 'local' ? 'Este computador' : `${hostName ?? 'Host SSH'} (SSH, sem conexão aberta)` },
  ];
  return (
    <>
      <dl className="fr-review">
        {rows.map((row) => (
          <div key={row.label} className="fr-review-row">
            <dt>{row.label}</dt><dd>{row.value}</dd>
            <button type="button" className="fr-link" onClick={() => onEdit(row.step)} aria-label={`Editar ${row.label}`}>Editar</button>
          </div>
        ))}
      </dl>
      <div className="fr-panel">
        <h2>Pendências</h2>
        {pending.length ? <ul className="fr-list">{pending.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="fr-muted">Nada pendente.</p>}
        <small className="fr-muted">Pendências não impedem o uso. Nada aqui está “conectado” até você autorizar e a conexão ser validada.</small>
      </div>
      <label className="fr-check"><input type="checkbox" checked={choices.vscodeImport} onChange={(event) => updateChoices({ vscodeImport: event.target.checked })} /><span>Revisar importação de configurações do VS Code depois do login (com prévia e confirmação; extensões não são copiadas).</span></label>
      <label className="fr-check"><input type="checkbox" checked={choices.restoreLastProject} onChange={(event) => updateChoices({ restoreLastProject: event.target.checked })} /><span>Reabrir o projeto mais recente ao iniciar.</span></label>
    </>
  );
}
