import { useRef, type KeyboardEvent } from 'react';
import { Activity, Bot, ClipboardCheck, FolderTree, GitBranch, Gauge, type LucideIcon } from 'lucide-react';
import { formatShortcut } from '../../lib/platform';
import { RIGHT_TABS, type RightTab } from '../../stores/right-panel-store';
import { Tooltip } from '../shared/Tooltip';

const TABS: Record<RightTab, { label: string; icon: LucideIcon; shortcut?: string[] }> = {
  files: { label: 'Arquivos', icon: FolderTree, shortcut: ['Mod', 'Shift', 'E'] },
  git: { label: 'Git', icon: GitBranch, shortcut: ['Mod', 'Shift', 'G'] },
  processes: { label: 'Processos', icon: Activity, shortcut: ['Mod', 'Shift', 'Y'] },
  resources: { label: 'Recursos da máquina', icon: Gauge },
  agents: { label: 'Agentes', icon: Bot },
  review: { label: 'Revisar alterações dos agentes', icon: ClipboardCheck },
};

export const rightTabPanelId = (tab: RightTab) => `right-panel-${tab}`;

/** Abas do painel direito, navegáveis por setas. */
export function RightPanelTabs({ active, onChange, badges = {} }: { active: RightTab; onChange: (tab: RightTab) => void; badges?: Partial<Record<RightTab, number>> }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const index = RIGHT_TABS.indexOf(active);
    const move = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!move) return;
    event.preventDefault();
    const next = RIGHT_TABS[(index + move + RIGHT_TABS.length) % RIGHT_TABS.length];
    onChange(next);
    queueMicrotask(() => ref.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus());
  };
  return (
    <div ref={ref} role="tablist" aria-label="Painel direito" className="cx-righttabs" onKeyDown={onKeyDown}>
      {RIGHT_TABS.map((tab) => {
        const { label, icon: Icon, shortcut } = TABS[tab];
        const selected = tab === active;
        return (
          <Tooltip key={tab} label={label} shortcut={shortcut ? formatShortcut(...shortcut) : undefined}>
            <button type="button" role="tab" id={`tab-${tab}`} data-tab={tab} aria-selected={selected} aria-controls={rightTabPanelId(tab)} aria-label={label} tabIndex={selected ? 0 : -1} className="cx-righttab" data-active={selected || undefined} onClick={() => onChange(tab)}>
              <Icon size={14} aria-hidden />
              {badges[tab] ? <span className="cx-righttab-badge" aria-label={`${badges[tab]} itens`}>{badges[tab]}</span> : null}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
