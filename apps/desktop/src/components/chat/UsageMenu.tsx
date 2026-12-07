import { AgentAvatar } from './AgentAvatar';
import { Menu } from '../shared/Menu';
import { formatRenewal, windowTitle } from '../../lib/agent-monitor/activity';
import { clampPercent, clock, freshness, shortWindow, usageTone } from '../../lib/agent-monitor/presentation';
import type { AgentStatus } from '../status-bar/status-model';

export function UsageMenu({ agentId, agentName, status }: { agentId: string; agentName: string; status: AgentStatus | undefined }) {
  const windows = status?.quota?.windows ?? [];
  const label = windows.length
    ? windows.map((window) => `${shortWindow(window.label)} ${clampPercent(window.usedPercent)}%`).join(' · ')
    : 'Uso indisponível';
  return (
    <Menu
      label="Consumo do agente"
      placement="top"
      width={300}
      anchorSelector=".chat-composer"
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="chat-context-trigger" aria-label={`Consumo de ${agentName}: ${label}`} title="Consumo informado pelo agente" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}>
          <span aria-hidden><AgentAvatar agentId={agentId} size={18} /></span><span>{label}</span>
        </button>
      )}
    >
      {() => {
        const now = Date.now();
        const fresh = freshness(status?.quota?.fetchedAt, now);
        return (
          <div className="chat-context-menu">
            <header><span aria-hidden><AgentAvatar agentId={agentId} size={30} /></span><div><strong>Consumo</strong><small>{agentName}</small></div></header>
            {windows.map((window) => {
              const percent = clampPercent(window.usedPercent);
              const renewal = window.resetsAt ? formatRenewal(window.resetsAt, now) : null;
              return (
                <div className="chat-usage-window" key={`${window.label}-${window.resetsAt}`} data-tone={usageTone(percent)}>
                  <div><span>{windowTitle(window.label)}</span><b>{percent}% usado</b></div>
                  <span className="chat-usage-bar" role="progressbar" aria-label={windowTitle(window.label)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></span>
                  <small>{100 - percent}% disponível{renewal ? ` · renova em ${renewal}` : ''}</small>
                </div>
              );
            })}
            {windows.length === 0 && <p>{status?.quotaNote ?? 'Este agente não disponibiliza dados de consumo horário ou semanal.'}</p>}
            {windows.length > 0 && <footer>Fonte: {status?.quota?.source ?? 'agente selecionado'}{fresh.at ? ` · lido às ${clock(fresh.at)}` : ''}{fresh.stale ? ' · desatualizado' : ''}</footer>}
          </div>
        );
      }}
    </Menu>
  );
}
