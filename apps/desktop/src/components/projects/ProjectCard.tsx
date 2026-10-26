import { Bot, Copy, FolderPlus, MoreHorizontal, SquareTerminal } from 'lucide-react';
import type { AgentSessionRecord } from '@cactos-ide/shared-types';
import { agentDisplayName, agentLogo } from '../../lib/agent-meta';
import {
  agentStatusKind,
  formatDuration,
  STATUS_LABEL,
  type CardLayout,
  type VisibleProperty,
  type WorktreeItem,
} from '../../lib/workspace-options';
import { basename } from '../../lib/agent-meta';
import { Menu, MenuItem } from '../shared/Menu';

type ProjectCardProps = {
  item: WorktreeItem;
  hostLabel: string;
  projectName?: string;
  sessions: AgentSessionRecord[];
  layout: CardLayout;
  properties: VisibleProperty[];
  active: boolean;
  onOpen: () => void;
  onOpenTerminal: () => void;
  onOpenAsProject?: () => void;
  onOpenAgents?: () => void;
  onCopyPath: () => void;
};

export function ProjectCard({
  item,
  hostLabel,
  projectName,
  sessions,
  layout,
  properties,
  active,
  onOpen,
  onOpenTerminal,
  onOpenAsProject,
  onOpenAgents,
  onCopyPath,
}: ProjectCardProps) {
  const show = (property: VisibleProperty) => properties.includes(property);
  const title = item.branch ?? 'HEAD desanexado';
  const folder = basename(item.path);
  const live = sessions.filter((session) => agentStatusKind(session.status) !== 'none');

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
          <span className={`cx-status-dot is-${item.status}`} role="img" aria-label={STATUS_LABEL[item.status]} />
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
        {layout === 'detailed' && show('agent') && live.map((session) => (
          <span key={session.id} className="cx-card-agent" title={`${agentDisplayName(session.agentId)} · ${STATUS_LABEL[agentStatusKind(session.status)]}`}>
            <AgentGlyph agentId={session.agentId} />
            <span className="cx-truncate">{agentDisplayName(session.agentId)}</span>
            {show('duration') && agentStatusKind(session.status) === 'running' && (
              <span className="cx-muted">{formatDuration(session.startedAt)}</span>
            )}
          </span>
        ))}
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
    </div>
  );
}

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
