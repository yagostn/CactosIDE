import { useEffect } from 'react';
import type { Project, Workspace } from '@cactos-ide/shared-types';
import { isTauriRuntime, listTerminals, type TerminalRecord } from '../../lib/runtime';
import { useWorkspaceTabs, type WorkspaceTab } from '../../stores/workspace-tabs-store';
import { basename } from '../../lib/agent-meta';

export const MAX_RESTORED_TERMINALS = 6;

/** Sessões PTY ainda em execução no backend que nenhuma aba de terminal conhece. */
export function missingSessions(records: TerminalRecord[], tabs: WorkspaceTab[], limit = MAX_RESTORED_TERMINALS): TerminalRecord[] {
  const known = new Set(tabs.filter((tab) => tab.kind === 'terminal' && tab.sessionId).map((tab) => tab.sessionId));
  return records.filter((record) => record.status === 'running' && !known.has(record.id)).slice(0, limit);
}

const restored = new Set<string>();

/**
 * Ao abrir um projeto, reabre como abas as sessões de terminal que continuam vivas no backend
 * (comportamento do antigo ConsoleWorkspace). Só reanexa; nunca cria processos nem retoma sessões mortas.
 */
export function useRestoreTerminals(project: Project | null, workspace: Workspace | null) {
  const projectId = project?.id ?? null;
  const workspaceId = workspace?.id ?? null;
  const path = project?.path ?? null;
  useEffect(() => {
    if (!isTauriRuntime || !projectId || !path) return;
    const key = `${projectId}:${workspaceId ?? 'sem-canvas'}`;
    if (restored.has(key)) return;
    restored.add(key);
    let cancelled = false;
    void listTerminals(path, workspaceId ?? undefined)
      .then((records) => {
        if (cancelled) return;
        const api = useWorkspaceTabs.getState();
        for (const record of missingSessions(records, api.tabs)) {
          api.open(
            { kind: 'terminal', projectId, workspaceId: workspaceId ?? null, title: `${basename(record.shell)} · ${basename(path)}`, sessionId: record.id, cwd: null },
            { activate: false },
          );
        }
      })
      .catch(() => restored.delete(key));
    return () => {
      cancelled = true;
      restored.delete(key);
    };
  }, [projectId, workspaceId, path]);
}
