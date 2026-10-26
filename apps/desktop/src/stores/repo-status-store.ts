import { create } from 'zustand';
import type { GitStatus, Project } from '@cactos-ide/shared-types';
import { gitStatus, runtimeErrorMessage } from '../lib/runtime';
import { gitNumstat, type GitNumstat } from '../lib/workspace-tools';

export type RepoSnapshot = {
  status: GitStatus | null;
  staged: GitNumstat[];
  unstaged: GitNumstat[];
  loading: boolean;
  error: string | null;
  updatedAt: number | null;
};

const EMPTY: RepoSnapshot = { status: null, staged: [], unstaged: [], loading: false, error: null, updatedAt: null };

type Store = {
  byProject: Record<string, RepoSnapshot>;
  refresh: (project: Project) => Promise<void>;
};

const inFlight = new Map<string, Promise<void>>();

/** Fonte única do estado Git de cada projeto, compartilhada por explorador, painel Git e barra inferior. */
export const useRepoStatus = create<Store>((set, get) => ({
  byProject: {},
  refresh: (project) => {
    const running = inFlight.get(project.id);
    if (running) return running;
    const patch = (value: Partial<RepoSnapshot>) =>
      set({ byProject: { ...get().byProject, [project.id]: { ...EMPTY, ...get().byProject[project.id], ...value } } });
    patch({ loading: true });
    const task = (async () => {
      try {
        const status = await gitStatus(project.path);
        // numstat é local-only; em SSH ou falha mantemos a lista sem contagens.
        const [staged, unstaged] = await Promise.all([
          gitNumstat(project.path, true).catch(() => []),
          gitNumstat(project.path, false).catch(() => []),
        ]);
        patch({ status, staged, unstaged, loading: false, error: null, updatedAt: Date.now() });
      } catch (caught) {
        patch({ loading: false, error: runtimeErrorMessage(caught, 'Não foi possível consultar o Git.') });
      } finally {
        inFlight.delete(project.id);
      }
    })();
    inFlight.set(project.id, task);
    return task;
  },
}));

export const selectRepo = (projectId: string | null) => (state: Store): RepoSnapshot =>
  (projectId ? state.byProject[projectId] : undefined) ?? EMPTY;
