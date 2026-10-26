import { RefreshCw } from 'lucide-react';
import { agentLogo } from '../../lib/agent-meta';
import { IconButton } from '../shared/IconButton';
import { Menu } from '../shared/Menu';
import { describeQuota, type AgentStatus } from './status-model';

type Props = { status: AgentStatus; checkedAt: number | null; loading: boolean; onRefresh: () => void };

function Logo({ id, name }: { id: string; name: string }) {
  const logo = agentLogo(id);
  return logo ? <img className="cx-agent-glyph" src={logo} alt="" aria-hidden /> : <span className="cx-agent-glyph cx-agent-glyph--text" aria-hidden>{name.slice(0, 1)}</span>;
}

/** Agente na barra inferior: ícone, nome curto, sessões ativas e cota (somente se verificada). */
export function AgentQuotaItem({ status, checkedAt, loading, onRefresh }: Props) {
  const quota = describeQuota(status);
  const summary = `${status.name}${status.runningSessions ? `, ${status.runningSessions} sessão ativa` : ''}. Cota: ${quota.label}`;
  return (
    <Menu
      label={`Detalhes de ${status.name}`}
      placement="top"
      width={320}
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="cx-status-item" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={summary} title={quota.tooltip} onClick={toggle}>
          <Logo id={status.id} name={status.name} />
          <span>{status.shortName}</span>
          {status.runningSessions > 0 && <span className="cx-status-live" aria-hidden>●{status.runningSessions > 1 ? status.runningSessions : ''}</span>}
          <span className="cx-quota" data-tone={quota.tone}>{quota.available ? quota.label : '—'}</span>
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
            <dt>Cota / uso</dt><dd>{quota.available ? quota.tooltip : 'Indisponível — o provedor não informa esse dado por API ou CLI autorizada, e a IDE não faz estimativas.'}</dd>
            <dt>Verificado</dt><dd>{checkedAt ? new Date(checkedAt).toLocaleTimeString('pt-BR') : '—'}</dd>
          </dl>
          <div className="cx-status-popover-actions">
            <IconButton label="Atualizar agentes" size="sm" onClick={onRefresh} loading={loading}><RefreshCw size={13} aria-hidden /></IconButton>
          </div>
        </div>
      )}
    </Menu>
  );
}
