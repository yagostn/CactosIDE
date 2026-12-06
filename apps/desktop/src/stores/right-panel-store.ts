import { create } from 'zustand';
import { readJson, writeJson } from '../lib/safe-storage';

export const RIGHT_PANEL_STORAGE_KEY = 'cactos-ide.right-panel.v1';
export type RightTab = 'files' | 'git' | 'processes' | 'resources' | 'agents' | 'review';
export const RIGHT_TABS: RightTab[] = ['files', 'review', 'git', 'processes', 'resources', 'agents'];

type State = { activeByWorkspace: Record<string, RightTab>; fallback: RightTab };
type Store = State & {
  tabFor: (workspaceId: string | null) => RightTab;
  setTab: (workspaceId: string | null, tab: RightTab) => void;
};

const isTab = (value: unknown): value is RightTab => RIGHT_TABS.includes(value as RightTab);
const isState = (value: unknown): value is Partial<State> => typeof value === 'object' && value !== null;

function load(): State {
  const saved = readJson<Partial<State>>(RIGHT_PANEL_STORAGE_KEY, {}, isState);
  const byWorkspace = Object.fromEntries(
    Object.entries(saved.activeByWorkspace ?? {}).filter(([, tab]) => isTab(tab)),
  ) as Record<string, RightTab>;
  return { activeByWorkspace: byWorkspace, fallback: isTab(saved.fallback) ? saved.fallback : 'files' };
}

export const useRightPanelStore = create<Store>((set, get) => ({
  ...load(),
  tabFor: (workspaceId) => (workspaceId ? get().activeByWorkspace[workspaceId] : undefined) ?? get().fallback,
  setTab: (workspaceId, tab) => {
    const next: State = {
      activeByWorkspace: workspaceId ? { ...get().activeByWorkspace, [workspaceId]: tab } : get().activeByWorkspace,
      fallback: tab,
    };
    set(next);
    writeJson(RIGHT_PANEL_STORAGE_KEY, next);
  },
}));
