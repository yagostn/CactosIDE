import { useState, type ReactNode } from 'react';
import { Bot, Check, ChevronDown, Copy, FolderPlus, MoreHorizontal, SquareTerminal, TriangleAlert } from 'lucide-react';
import type { AgentSessionRecord } from '@cactos-ide/shared-types';
import { agentDisplayName, agentLogo } from '../../lib/agent-meta';
import {
  agentStatusKind,
  STATUS_LABEL,
  type CardLayout,
  type VisibleProperty,
  type WorktreeItem,
} from '../../lib/workspace-options';
import { basename } from '../../lib/agent-meta';
import { Menu, MenuItem } from '../shared/Menu';
import type { AgentRow } from '../../lib/sidebar-activity';

type ProjectCardProps = {
  item: WorktreeItem;
  hostLabel: string;
  projectName?: string;
  sessions: AgentSessionRecord[];
  layout: CardLayout;
  properties: VisibleProperty[];
  active: boolean;
  /** Há terminal, chat ou canvas aberto aqui: bolinha verde. */
  connected?: boolean;
  /** Agentes em uso (e os que acabaram de terminar) neste worktree. */
  agents?: AgentRow[];
  onOpen: () => void;
  onOpenTerminal: () => void;
  onOpenAsProject?: () => void;
  onOpenAgents?: () => void;
  onCopyPath: () => void;
  children?: ReactNode;
};

export function ProjectCard({
  item,
  hostLabel,
  projectName,
  sessions,
  layout,
  properties,
  active,
  connected = false,
  agents = [],
  onOpen,
  onOpenTerminal,
  onOpenAsProject,
  onOpenAgents,
  onCopyPath,
  children,
}: ProjectCardProps) {
  const show = (property: VisibleProperty) => properties.includes(property);
  const title = item.branch ?? 'HEAD desanexado';
  const folder = basename(item.path);
  const live = sessions.filter((session) => agentStatusKind(session.status) !== 'none');
  const [agentsOpen, setAgentsOpen] = useState(true);
  // Verde = conectado (algo aberto aqui) ou agente executando; os demais estados de agente mantêm a cor própria.
  const dot = item.status === 'none' || item.status === 'idle' ? (connected ? 'connected' : item.status) : item.status;
  const dotLabel = dot === 'connected' ? 'Conectado: há terminal, chat ou canvas aberto' : STATUS_LABEL[item.status];

  return (
    <div className="cx-card" data-active={active || undefined} data-layout={layout}>
      <button
        type="button"
        className="cx-card-main"
        aria-current={active ? 'true' : undefined}
        title={`${title} — ${item.path}`}
        onClick={onOpen}
      >
        <span className="cx-card-title">
          <span className={`cx-status-dot is-${dot}`} role="img" aria-label={dotLabel} />
          <span className="cx-truncate">{title}</span>
          {item.primary && <span className="cx-chip">primária</span>}
          {layout === 'compact' && show('agent') && live[0] && (
            <AgentGlyph agentId={live[0].agentId} />
          )}
        </span>
        {layout === 'detailed' && (
          <span className="cx-card-meta">
            {projectName && <span className="cx-chip cx-chip--muted">{projectName}</span>}
            {show('host') && <span className="cx-chip cx-chip--muted">{hostLabel}</span>}
            {show('branch') && folder !== title && <span className="cx-truncate cx-muted">{folder}</span>}
          </span>
        )}
      </button>
      <Menu
        label={`Ações de ${title}`}
        align="end"
        width={220}
        trigger={({ open, toggle, ref, menuId }) => (
          <button
            ref={ref}
            type="button"
            className="cx-card-more"
            aria-label={`Ações de ${title}`}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            onClick={toggle}
          >
            <MoreHorizontal size={14} aria-hidden />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem icon={<SquareTerminal size={14} />} onSelect={() => { close(); onOpenTerminal(); }}>
              Abrir terminal aqui
            </MenuItem>
            {onOpenAgents && (
              <MenuItem icon={<Bot size={14} />} onSelect={() => { close(); onOpenAgents(); }}>
                Iniciar agente (sala de agentes)
              </MenuItem>
            )}
            <MenuItem icon={<Copy size={14} />} onSelect={() => { close(); onCopyPath(); }}>
              Copiar caminho
            </MenuItem>
            {onOpenAsProject && (
              <MenuItem icon={<FolderPlus size={14} />} onSelect={() => { close(); onOpenAsProject(); }}>
                Abrir como projeto
              </MenuItem>
            )}
          </>
        )}
      </Menu>
      {layout === 'detailed' && show('agent') && agents.length > 0 && (
        <div className="cx-agents" role="group" aria-label="Agentes">
          {agents.length > 1 && (
            <button type="button" className="cx-agents-head" aria-expanded={agentsOpen} onClick={() => setAgentsOpen((value) => !value)}>
              <span>{agents.length} agentes</span>
              <ChevronDown size={13} aria-hidden data-open={agentsOpen} />
            </button>
          )}
          {(agents.length === 1 || agentsOpen) && agents.map((row) => (
            <button key={row.id} type="button" className="cx-agent-row" data-state={row.state} title={`${row.agentName} · ${row.title}`} onClick={onOpenAgents ?? onOpen}>
              <span className="cx-agent-state" aria-label={STATE_LABEL[row.state]} role="img">
                {row.state === 'done' ? <Check size={12} aria-hidden /> : row.state === 'error' ? <TriangleAlert size={12} aria-hidden /> : <span className="cx-agent-pulse" aria-hidden />}
              </span>
              <AgentGlyph agentId={row.agentId} />
              <span className="cx-truncate cx-agent-title">{row.title}</span>
              {row.elapsed && <span className="cx-agent-elapsed">{row.elapsed}</span>}
            </button>
          ))}
        </div>
      )}
      {children && <div className="cx-card-content">{children}</div>}
    </div>
  );
}

const STATE_LABEL: Record<AgentRow['state'], string> = { running: 'Executando', waiting: 'Aguardando', error: 'Com erro', done: 'Concluído' };

function AgentGlyph({ agentId }: { agentId: string }) {
  const logo = agentLogo(agentId);
  return logo ? (
    <img className="cx-agent-glyph" src={logo} alt="" aria-hidden />
  ) : (
    <span className="cx-agent-glyph cx-agent-glyph--text" aria-hidden>
      {agentDisplayName(agentId).slice(0, 1)}
    </span>
  );
}
