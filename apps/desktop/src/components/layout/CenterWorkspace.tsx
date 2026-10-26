import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { EmptyState } from '../shared/EmptyState';

type CenterWorkspaceProps = {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  /**
   * Chave do "slot" de renderização da aba. Abas com o mesmo slot compartilham uma única
   * instância montada (ex.: todas as abas de Canvas usam o mesmo ReactFlow).
   */
  slotOf?: (tab: WorkspaceTab) => string;
  renderTab: (tab: WorkspaceTab) => ReactNode;
  empty?: ReactNode;
};

const defaultSlot = (tab: WorkspaceTab) => tab.id;

/**
 * Hospeda o conteúdo das abas. Cada slot é montado na primeira ativação e permanece montado
 * (oculto) enquanto existir alguma aba que o use, preservando PTY, Monaco e conversas.
 */
export function CenterWorkspace({ tabs, activeTabId, slotOf = defaultSlot, renderTab, empty }: CenterWorkspaceProps) {
  const [mounted, setMounted] = useState<string[]>([]);
  const slotOfRef = useRef(slotOf);
  slotOfRef.current = slotOf;

  const active = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const activeSlot = active ? slotOf(active) : null;

  useEffect(() => {
    setMounted((current) => {
      const live = new Set(tabs.map((tab) => slotOfRef.current(tab)));
      const kept = current.filter((slot) => live.has(slot));
      const next = activeSlot && !kept.includes(activeSlot) ? [...kept, activeSlot] : kept;
      return next.length === current.length && next.every((slot, index) => slot === current[index])
        ? current
        : next;
    });
  }, [tabs, activeSlot]);

  const slotTab = new Map<string, WorkspaceTab>();
  for (const tab of tabs) {
    const slot = slotOf(tab);
    const existing = slotTab.get(slot);
    if (!existing || tab.id === activeTabId) slotTab.set(slot, tab);
  }

  return (
    <div className="cx-center-content">
      {mounted.map((slot) => {
        const tab = slotTab.get(slot);
        if (!tab) return null;
        const visible = slot === activeSlot;
        return (
          <div
            key={slot}
            className="cx-center-slot"
            data-visible={visible || undefined}
            aria-hidden={!visible}
            hidden={!visible}
          >
            {renderTab(tab)}
          </div>
        );
      })}
      {!active && (empty ?? <EmptyState title="Nenhuma aba aberta" description="Use + para abrir um terminal, chat ou canvas." />)}
    </div>
  );
}
