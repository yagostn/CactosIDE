import { create } from 'zustand';
import { readJson, writeJson } from '../lib/safe-storage';

export const LAYOUT_STORAGE_KEY = 'cactos-ide.layout.v1';
export const LAYOUT_LIMITS = {
  sidebar: { min: 220, max: 420, fallback: 272 },
  right: { min: 300, max: 760, fallback: 400 },
} as const;

export type LayoutState = {
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  rightWidth: number;
  rightOpen: boolean;
};

type LayoutStore = LayoutState & {
  setSidebarWidth: (width: number) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  setRightWidth: (width: number) => void;
  setRightOpen: (open: boolean) => void;
  toggleRight: () => void;
};

export const clampWidth = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(value)));

function isLayoutPartial(value: unknown): value is Partial<LayoutState> {
  return typeof value === 'object' && value !== null;
}

function load(): LayoutState {
  const saved = readJson<Partial<LayoutState>>(LAYOUT_STORAGE_KEY, {}, isLayoutPartial);
  const { sidebar, right } = LAYOUT_LIMITS;
  return {
    sidebarWidth:
      typeof saved.sidebarWidth === 'number'
        ? clampWidth(saved.sidebarWidth, sidebar.min, sidebar.max)
        : sidebar.fallback,
    sidebarCollapsed: saved.sidebarCollapsed === true,
    rightWidth:
      typeof saved.rightWidth === 'number'
        ? clampWidth(saved.rightWidth, right.min, right.max)
        : right.fallback,
    rightOpen: saved.rightOpen !== false,
  };
}

const persist = (state: LayoutState) =>
  writeJson(LAYOUT_STORAGE_KEY, {
    sidebarWidth: state.sidebarWidth,
    sidebarCollapsed: state.sidebarCollapsed,
    rightWidth: state.rightWidth,
    rightOpen: state.rightOpen,
  });

export const useLayoutStore = create<LayoutStore>((set, get) => {
  const apply = (patch: Partial<LayoutState>) => {
    set(patch);
    persist(get());
    window.dispatchEvent(new Event('cactos-ide:layout-changed'));
  };
  return {
    ...load(),
    setSidebarWidth: (width) =>
      apply({
        sidebarWidth: clampWidth(width, LAYOUT_LIMITS.sidebar.min, LAYOUT_LIMITS.sidebar.max),
      }),
    setSidebarCollapsed: (sidebarCollapsed) => apply({ sidebarCollapsed }),
    toggleSidebar: () => apply({ sidebarCollapsed: !get().sidebarCollapsed }),
    setRightWidth: (width) =>
      apply({ rightWidth: clampWidth(width, LAYOUT_LIMITS.right.min, LAYOUT_LIMITS.right.max) }),
    setRightOpen: (rightOpen) => apply({ rightOpen }),
    toggleRight: () => apply({ rightOpen: !get().rightOpen }),
  };
});
