import { RefreshCw } from 'lucide-react';
import { agentLogo } from '../../lib/agent-meta';
import { IconButton } from '../shared/IconButton';
import { Menu } from '../shared/Menu';
import { describeQuota, type AgentStatus } from './status-model';
import { CONSENT_AGENTS, setUsageConsent, useUsageConsent, type ConsentAgent } from './usage-consent';

type Props = { status: AgentStatus; checkedAt: number | null; loading: boolean; onRefresh: () => void };

function Logo({ id, name }: { id: string; name: string }) {
  const logo = agentLogo(id);
  return logo ? <img className="cx-agent-glyph" src={logo} alt="" aria-hidden /> : <span className="cx-agent-glyph cx-agent-glyph--text" aria-hidden>{name.slice(0, 1)}</span>;
}

/** Agente na barra inferior: ícone, nome curto, sessões ativas e cota (somente se verificada). */
export function AgentQuotaItem({ status, checkedAt, loading, onRefresh }: Props) {
  const quota = describeQuota(status);
  const needsConsent = (CONSENT_AGENTS as readonly string[]).includes(status.id);
  const consented = useUsageConsent(status.id);
  const summary = `${status.name}${status.runningSessions ? `, ${status.runningSessions} sessão ativa` : ''}. Cota: ${quota.label}`;
  return (
    <Menu
      label={`Detalhes de ${status.name}`}
      placement="top"
      width={320}
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="cx-status-item" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={summary} title={quota.available ? quota.tooltip : needsConsent && !consented ? `${status.name}: clique para ativar a exibição do uso (pede sua autorização).` : status.quotaNote ?? quota.tooltip} onClick={toggle}>
          <Logo id={status.id} name={status.name} />
          <span>{status.shortName}</span>
          {status.runningSessions > 0 && <span className="cx-status-live" aria-hidden>●{status.runningSessions > 1 ? status.runningSessions : ''}</span>}
          <span className="cx-quota" data-tone={quota.available ? quota.tone : needsConsent && !consented ? 'warn' : 'muted'}>{quota.available ? quota.label : needsConsent && !consented ? 'Ativar' : status.quotaNote ? '!' : '—'}</span>
        </button>
      )}
    >
      {() => (
        <div className="cx-status-popover">
          <div className="cx-status-popover-head"><Logo id={status.id} name={status.name} /><strong>{status.name}</strong></div>
          <dl className="cx-kv">
            <dt>Provedor</dt><dd>{status.provider}</dd>
            <dt>Agente (CLI)</dt><dd>{status.installed ? `instalado${status.version ? ` · ${status.version}` : ''}` : 'não instalado'}</dd>
            <dt>Modelo</dt><dd>Definido pela sessão/CLI; a Cactos não o infere.</dd>
            <dt>Sessões ativas</dt><dd>{status.runningSessions}</dd>
            <dt>Cota / uso</dt><dd>{quota.available ? quota.tooltip : status.quotaNote ?? (needsConsent && !consented ? 'Desativado. Ative abaixo para mostrar o uso desta conta.' : 'Indisponível — não há fonte autorizada para esse dado, e a IDE não faz estimativas.')}</dd>
            <dt>Verificado</dt><dd>{checkedAt ? new Date(checkedAt).toLocaleTimeString('pt-BR') : '—'}</dd>
          </dl>
          {needsConsent && (
            <div className="cx-usage-consent">
              {!consented ? (
                <>
                  <p>Para mostrar o uso do {status.name}, o Cactos lê a credencial de login que o próprio {status.name} guardou no seu computador (no macOS o sistema pede sua permissão ao Keychain) e consulta a API do provedor. A credencial não é salva nem enviada a terceiros; só os percentuais são exibidos.</p>
                  <button type="button" className="cx-status-consent-button" onClick={() => { setUsageConsent(status.id as ConsentAgent, true); onRefresh(); }}>Ativar uso do {status.shortName}</button>
                </>
              ) : (
                <button type="button" className="cx-status-consent-button" onClick={() => { setUsageConsent(status.id as ConsentAgent, false); onRefresh(); }}>Desativar uso do {status.shortName}</button>
              )}
            </div>
          )}
          <div className="cx-status-popover-actions">
            <IconButton label="Atualizar agentes" size="sm" onClick={onRefresh} loading={loading}><RefreshCw size={13} aria-hidden /></IconButton>
          </div>
        </div>
      )}
    </Menu>
  );
}
