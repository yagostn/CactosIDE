import { useEffect, useState, type ReactNode } from 'react';
import { Bot, Check, ChevronDown, Copy, FolderPlus, GitBranch, MessageSquare, MoreHorizontal, SquareTerminal, Trash2, TriangleAlert } from 'lucide-react';
import type { AgentSessionRecord } from '@cactos-ide/shared-types';
import { agentDisplayName, agentLogo } from '../../lib/agent-meta';
import {
  agentStatusKind,
  type CardLayout,
  type VisibleProperty,
  type WorktreeItem,
} from '../../lib/workspace-options';
import { basename } from '../../lib/agent-meta';
import { Menu, MenuItem } from '../shared/Menu';
import type { AgentRow } from '../../lib/sidebar-activity';
import type { WorktreeActivity } from '../../lib/sidebar-activity';
import { readJson, writeJson } from '../../lib/safe-storage';
import { SwitchBranchDialog } from './SwitchBranchDialog';

const REMOVED_AGENT_ROWS_KEY = 'cactos-ide.sidebar-removed-agent-rows.v1';
const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

type ProjectCardProps = {
  item: WorktreeItem;
  hostLabel: string;
  projectName?: string;
  sessions: AgentSessionRecord[];
  layout: CardLayout;
  properties: VisibleProperty[];
  active: boolean;
  activity: WorktreeActivity;
  /** Agentes em uso (e os que acabaram de terminar) neste worktree. */
  agents?: AgentRow[];
  onOpen: () => void;
  onOpenTerminal: () => void;
  onOpenAsProject?: () => void;
  onOpenAgents?: () => void;
  onOpenAgentSession: (sessionId: string) => void;
  onOpenCliAgentTab: (tabId: string) => void;
  onCopyPath: () => void;
  onBranchChanged: () => void;
  onOpenExistingWorktree: (path: string, branch: string) => void;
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
  activity,
  agents = [],
  onOpen,
  onOpenTerminal,
  onOpenAsProject,
  onOpenAgents,
  onOpenAgentSession,
  onOpenCliAgentTab,
  onCopyPath,
  onBranchChanged,
  onOpenExistingWorktree,
  children,
}: ProjectCardProps) {
  const show = (property: VisibleProperty) => properties.includes(property);
  const title = item.branch ?? 'HEAD desanexado';
  const folder = basename(item.path);
  const live = sessions.filter((session) => agentStatusKind(session.status) !== 'none');
  const [agentsOpen, setAgentsOpen] = useState(true);
  const [switchBranchOpen, setSwitchBranchOpen] = useState(false);
  const [removedAgents, setRemovedAgents] = useState<string[]>(() => readJson(REMOVED_AGENT_ROWS_KEY, [], isStringList));
  const shownAgents = agents.filter((row) => !removedAgents.includes(row.id));
  useEffect(() => writeJson(REMOVED_AGENT_ROWS_KEY, removedAgents), [removedAgents]);
  const dot = activity === 'attention' ? 'attention' : activity === 'running' ? 'active' : 'complete';
  const dotLabel = activity === 'attention' ? 'Aguardando intervenção ou permissão' : activity === 'running' ? 'Agente ou terminal em execução' : 'Tudo finalizado';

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
            <MenuItem icon={<GitBranch size={14} />} onSelect={() => { close(); setSwitchBranchOpen(true); }}>
              Trocar de branch
            </MenuItem>
            {onOpenAsProject && (
              <MenuItem icon={<FolderPlus size={14} />} onSelect={() => { close(); onOpenAsProject(); }}>
                Abrir como projeto
              </MenuItem>
            )}
          </>
        )}
      </Menu>
      <SwitchBranchDialog open={switchBranchOpen} onOpenChange={setSwitchBranchOpen} projectPath={item.path} currentBranch={item.branch} onChanged={onBranchChanged} onOpenExistingWorktree={onOpenExistingWorktree} />
      {layout === 'detailed' && show('agent') && shownAgents.length > 0 && (
        <div className="cx-agents" role="group" aria-label="Agentes">
          {shownAgents.length > 1 && (
            <button type="button" className="cx-agents-head" aria-expanded={agentsOpen} onClick={() => setAgentsOpen((value) => !value)}>
              <span>{shownAgents.length} {shownAgents.some((row) => row.source === 'terminal') ? 'sessões' : 'agentes'}</span>
              <ChevronDown size={13} aria-hidden data-open={agentsOpen} />
            </button>
          )}
          {(shownAgents.length === 1 || agentsOpen) && shownAgents.map((row) => (
            <div key={`${row.source === 'chat' ? 'chat' : 'terminal'}:${row.id}`} className="cx-agent-row-wrap">
            <button type="button" className="cx-agent-row" data-state={row.state} aria-label={rowLabel(row)} title={rowLabel(row)} onClick={() => row.source === 'chat' ? onOpenAgentSession(row.id) : onOpenCliAgentTab(row.id)}>
              <span className="cx-agent-state" aria-label={row.source === 'terminal' ? 'Terminal aberto' : STATE_LABEL[row.state]} role="img">
                {row.state === 'open' ? <span className="cx-agent-pulse" aria-hidden /> : row.state === 'done' ? <Check size={12} aria-hidden /> : row.state === 'error' ? <TriangleAlert size={12} aria-hidden /> : <span className="cx-agent-pulse" aria-hidden />}
              </span>
              {row.agentId && <AgentGlyph agentId={row.agentId} />}
              <span className="cx-agent-source" role="img" aria-label={row.source === 'cli' ? 'Terminal CLI' : row.source === 'terminal' ? 'Terminal' : 'Chat'}>{row.source === 'chat' ? <MessageSquare size={13} aria-hidden /> : <SquareTerminal size={13} aria-hidden />}</span>
              <span className="cx-truncate cx-agent-title">{row.title}</span>
              {row.elapsed && <span className="cx-agent-elapsed">{row.elapsed}</span>}
            </button>
            {row.source === 'chat' && <Menu label={`Ações de ${row.title}`} align="end" width={190} trigger={({ open, toggle, ref, menuId }) => <button ref={ref} type="button" className="cx-agent-more" aria-label={`Ações de ${row.title}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><MoreHorizontal size={14} aria-hidden /></button>}>
              {(close) => <MenuItem icon={<Trash2 size={14} />} onSelect={() => { close(); setRemovedAgents((items) => [...new Set([...items, row.id])]); }}>Excluir da lista</MenuItem>}
            </Menu>}
            </div>
          ))}
        </div>
      )}
      {children && <div className="cx-card-content">{children}</div>}
    </div>
  );
}

const STATE_LABEL: Record<AgentRow['state'], string> = { running: 'Executando', waiting: 'Aguardando', error: 'Com erro', done: 'Concluído', open: 'Aba CLI aberta' };

function rowLabel(row: AgentRow): string {
  return row.source === 'terminal' ? `Terminal · ${row.title}` : `${row.source === 'cli' ? 'CLI' : 'Chat'} · ${row.agentName} · ${row.title}`;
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
