import { create } from 'zustand';
import type { Project, Workspace } from '@workflow-ide/shared-types';

type IdeStore = {
  projects: Project[];
  activeProject: Project | null;
  activeWorkspace: Workspace | null;
  commandPaletteOpen: boolean;
  setProjects: (projects: Project[]) => void;
  setActiveProject: (project: Project | null) => void;
  setActiveWorkspace: (workspace: Workspace | null) => void;
  setCommandPaletteOpen: (open: boolean) => void;
};

export const useIdeStore = create<IdeStore>((set) => ({
  projects: [],
  activeProject: null,
  activeWorkspace: null,
  commandPaletteOpen: false,
  setProjects: (projects) => set({ projects }),
  setActiveProject: (activeProject) => set({ activeProject }),
  setActiveWorkspace: (activeWorkspace) => set({ activeWorkspace }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
}));
