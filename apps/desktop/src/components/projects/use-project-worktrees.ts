import { useCallback, useEffect, useRef, useState } from 'react';
import type { GitWorktree, Project } from '@cactos-ide/shared-types';
import { gitRemoteUrl, gitWorktrees } from '../../lib/runtime';
import { parseGitHubRemote, type GitHubRemote } from '../../lib/git-remote';

export type ProjectGitInfo = {
  loading: boolean;
  worktrees: GitWorktree[];
  /** Falha real ao listar (projeto sem Git, SSH indisponível…). Vazio não é falha. */
  error: string | null;
  remote: GitHubRemote | null;
};

const EMPTY: ProjectGitInfo = { loading: true, worktrees: [], error: null, remote: null };

/** Carrega worktrees Git reais e o remote GitHub dos projetos informados. Sem dados simulados. */
export function useProjectGitInfo(projects: Project[]) {
  const [info, setInfo] = useState<Record<string, ProjectGitInfo>>({});
  const requested = useRef(new Map<string, string>());

  const load = useCallback(async (project: Project) => {
    setInfo((current) => ({ ...current, [project.id]: { ...(current[project.id] ?? EMPTY), loading: true } }));
    const [worktrees, remoteUrl] = await Promise.allSettled([
      gitWorktrees(project.path),
      gitRemoteUrl(project.path),
    ]);
    setInfo((current) => ({
      ...current,
      [project.id]: {
        loading: false,
        worktrees: worktrees.status === 'fulfilled' ? worktrees.value : [],
        error:
          worktrees.status === 'rejected'
            ? worktrees.reason instanceof Error
              ? worktrees.reason.message
              : String(worktrees.reason)
            : null,
        remote: remoteUrl.status === 'fulfilled' ? parseGitHubRemote(remoteUrl.value) : null,
      },
    }));
  }, []);

  useEffect(() => {
    for (const project of projects) {
      if (requested.current.get(project.id) === project.path) continue;
      requested.current.set(project.id, project.path);
      void load(project);
    }
  }, [projects, load]);

  const refresh = useCallback(
    (project: Project) => {
      requested.current.set(project.id, project.path);
      return load(project);
    },
    [load],
  );

  return { info, refresh };
}
