import { useRef, useState, type KeyboardEvent } from 'react';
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
  LayoutGrid,
  MessageSquare,
  Plus,
  SquareTerminal,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { TabKind, WorkspaceTab } from '../../stores/workspace-tabs-store';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem } from '../shared/Menu';

const KIND_ICON: Record<TabKind, LucideIcon> = {
  home: House,
  canvas: LayoutGrid,
  terminal: SquareTerminal,
  chat: MessageSquare,
  file: FileCode2,
  tool: Bot,
};

const TOOL_ICON = { tasks: ListTodo, agents: Bot, workflows: Workflow, debug: Bug, browser: Globe, notes: NotebookPen, logs: ScrollText } as const;

type WorkspaceTabBarProps = {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  canCreate: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onReorder: (fromId: string, toId: string) => void;
  onCreate: (kind: 'canvas' | 'terminal' | 'chat') => void;
};

export function WorkspaceTabBar({
  tabs,
  activeTabId,
  canCreate,
  onSelect,
  onClose,
  onReorder,
  onCreate,
}: WorkspaceTabBarProps) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((tab) => tab.id === activeTabId);
    if (index === -1) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      onSelect(next.id);
      queueMicrotask(() => listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${next.id}"]`)?.focus());
      event.preventDefault();
    } else if (event.key === 'Delete') {
      onClose(tabs[index].id);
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
        {tabs.map((tab) => {
          const Icon = tab.kind === 'tool' && tab.tool ? TOOL_ICON[tab.tool] : KIND_ICON[tab.kind];
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className="cx-tab"
              data-active={active || undefined}
              data-drop-target={overId === tab.id && dragId !== tab.id ? true : undefined}
              draggable
              onDragStart={(event) => {
                setDragId(tab.id);
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/x-cactos-tab', tab.id);
              }}
              onDragOver={(event) => {
                if (!dragId) return;
                event.preventDefault();
                setOverId(tab.id);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragId) onReorder(dragId, tab.id);
                setDragId(null);
                setOverId(null);
              }}
              onDragEnd={() => {
                setDragId(null);
                setOverId(null);
              }}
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
                onClick={() => onSelect(tab.id)}
              >
                <Icon size={14} aria-hidden />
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
        width={200}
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
        {(close) => (
          <>
            <MenuItem
              icon={<SquareTerminal size={14} />}
              onSelect={() => {
                close();
                onCreate('terminal');
              }}
            >
              Terminal
            </MenuItem>
            <MenuItem
              icon={<MessageSquare size={14} />}
              onSelect={() => {
                close();
                onCreate('chat');
              }}
            >
              Chat
            </MenuItem>
            <MenuItem
              icon={<LayoutGrid size={14} />}
              onSelect={() => {
                close();
                onCreate('canvas');
              }}
            >
              Canvas
            </MenuItem>
          </>
        )}
      </Menu>
    </div>
  );
}
