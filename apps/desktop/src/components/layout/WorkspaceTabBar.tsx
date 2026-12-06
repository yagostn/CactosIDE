import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Bot,
  FileCode2,
  House,
  ListTodo,
  Bug,
  Workflow,
  Globe,
  NotebookPen,
  ScrollText,
  MessageSquare,
  Plus,
  SquareTerminal,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { TabKind, ToolKind, WorkspaceTab } from '../../stores/workspace-tabs-store';
import { IconButton } from '../shared/IconButton';
import { Menu } from '../shared/Menu';
import { CanvasIcon } from '../shared/CanvasIcon';
import { useRowReorder } from '../projects/use-row-reorder';
import { agentLogo } from '../../lib/agent-meta';
import { NewTabMenuBody } from './NewTabMenu';
import { readStoredPreferences } from '../../lib/preferences-storage';

const KIND_ICON: Record<TabKind, LucideIcon | typeof CanvasIcon> = {
  home: House,
  canvas: CanvasIcon,
  terminal: SquareTerminal,
  chat: MessageSquare,
  file: FileCode2,
  tool: Bot,
};

const TOOL_ICON = { tasks: ListTodo, agents: Bot, workflows: Workflow, debug: Bug, browser: Globe, notes: NotebookPen, logs: ScrollText, exec: ScrollText } as const satisfies Record<ToolKind, unknown>;

type WorkspaceTabBarProps = {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  canCreate: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  /** Arrastar/Alt+setas: mover `fromId` para antes/depois de `toId`. */
  onReorder: (fromId: string, toId: string, placement: 'before' | 'after') => void;
  onCreate: (kind: 'canvas' | 'terminal' | 'chat') => void;
  /** Abre o agente CLI escolhido numa nova aba com PTY próprio. */
  onCreateAgent?: (agent: { id: string; name: string; path: string }, mode: 'terminal' | 'chat') => void;
  onManageAgents?: () => void;
  /** Projeto remoto (SSH): agentes locais não se aplicam. */
  remote?: boolean;
};

export function WorkspaceTabBar({
  tabs,
  activeTabId,
  canCreate,
  onSelect,
  onClose,
  onReorder,
  onCreate,
  onCreateAgent,
  onManageAgents,
  remote = false,
}: WorkspaceTabBarProps) {
  const [preferenceTick, setPreferenceTick] = useState(0);
  useEffect(() => {
    const refresh = () => setPreferenceTick((value) => value + 1);
    window.addEventListener('cactos-ide:preferences', refresh);
    return () => window.removeEventListener('cactos-ide:preferences', refresh);
  }, []);
  const tabOrder = useMemo(() => {
    try { return (JSON.parse(readStoredPreferences() ?? '{}') as { tabOrder?: string }).tabOrder ?? 'recent'; }
    catch { return 'recent'; }
  }, [preferenceTick]);
  const orderedTabs = useMemo(() => {
    if (tabOrder === 'manual') return tabs;
    return [...tabs].sort((a, b) => tabOrder === 'alphabetical'
      ? a.title.localeCompare(b.title, 'pt-BR')
      : (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0));
  }, [tabs, tabOrder]);
  const reorder = useRowReorder(orderedTabs.map((tab) => tab.id), (_next, info) => info && onReorder(info.id, info.targetId, info.placement), { axis: 'x', threshold: 5 });
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = orderedTabs.findIndex((tab) => tab.id === activeTabId);
    if (index === -1) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const next = orderedTabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + orderedTabs.length) % orderedTabs.length];
      onSelect(next.id);
      queueMicrotask(() => listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${next.id}"]`)?.focus());
      event.preventDefault();
    } else if (event.key === 'Delete') {
      onClose(orderedTabs[index].id);
      event.preventDefault();
    }
  };

  return (
    <div className="cx-tabbar">
      <div
        ref={listRef}
        role="tablist"
        aria-label="Abas do workspace"
        className="cx-tabbar-list"
        onKeyDown={onKeyDown}
      >
        {orderedTabs.map((tab) => {
          const Icon = tab.kind === 'tool' && tab.tool ? TOOL_ICON[tab.tool] : KIND_ICON[tab.kind];
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className="cx-tab"
              data-active={active || undefined}
              ref={reorder.register(tab.id)}
              data-dragging={reorder.dragging === tab.id || undefined}
              data-drop={reorder.drop?.id === tab.id ? reorder.drop.placement : undefined}
              {...reorder.handleProps(tab.id)}
              onAuxClick={(event) => {
                if (event.button === 1) onClose(tab.id);
              }}
            >
              <button
                type="button"
                role="tab"
                data-tab-id={tab.id}
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                title={tab.path ?? tab.title}
                className="cx-tab-select"
                onClick={() => { if (!reorder.consumeClick()) onSelect(tab.id); }}
              >
                {tab.agentId && agentLogo(tab.agentId) ? <img className="cx-tab-agent-logo" src={agentLogo(tab.agentId)!} alt="" aria-hidden /> : <Icon size={14} aria-hidden />}
                <span className="cx-tab-title">{tab.title}</span>
                {tab.dirty && <i className="cx-tab-dirty" role="img" aria-label="Alterações não salvas" />}
                {tab.kind === 'terminal' && tab.live && (
                  <i className="cx-tab-live" role="img" aria-label="Sessão em execução" />
                )}
              </button>
              <button
                type="button"
                className="cx-tab-close"
                aria-label={`Fechar ${tab.title}`}
                tabIndex={-1}
                onClick={() => onClose(tab.id)}
              >
                <X size={12} aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
      <Menu
        label="Nova aba"
        width={300}
        trigger={({ open, toggle, ref, menuId }) => (
          <IconButton
            ref={ref}
            label="Nova aba"
            disabled={!canCreate}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            onClick={toggle}
          >
            <Plus size={16} aria-hidden />
          </IconButton>
        )}
      >
        {(close) => <NewTabMenuBody close={close} onCreate={onCreate} onCreateAgent={onCreateAgent} onManageAgents={onManageAgents} remote={remote} />}
      </Menu>
    </div>
  );
}
