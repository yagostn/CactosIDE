import { useCallback, useMemo, useRef } from 'react';
import type { Project } from '@cactos-ide/shared-types';
import { basename } from '../../lib/agent-meta';
import { desktopOs } from '../../lib/platform';
import { agentLaunchLine } from '../canvas/shell-command';
import type { WorkspaceTab } from '../../stores/workspace-tabs-store';
import { TerminalView } from './TerminalView';

type TerminalTabProps = {
  tab: WorkspaceTab;
  project: Project | null;
  onPatch: (id: string, patch: Partial<Omit<WorkspaceTab, 'id' | 'kind'>>) => void;
};

/** Terminal de uma aba: PTY real, cwd do projeto/worktree e título derivado de shell + projeto. */
export function TerminalTab({ tab, project, onPatch }: TerminalTabProps) {
  const effectiveProject = useMemo(
    () => (project && tab.cwd ? { ...project, path: tab.cwd } : project),
    // O objeto precisa ser estável para não recriar o PTY a cada render.
    [project?.id, project?.path, tab.cwd],
  );
  const onSessionId = useCallback(
    (sessionId: string | null) => onPatch(tab.id, { sessionId, live: sessionId !== null }),
    [onPatch, tab.id],
  );
  // Aba de agente: a linha que inicia a CLI só existe enquanto `launch` está ligado (clique explícito) e é
  // calculada uma vez; abas restauradas nunca reiniciam o agente sozinhas.
  const initialInput = useRef<string | null | undefined>(undefined);
  if (initialInput.current === undefined) {
    try {
      initialInput.current = tab.launch && tab.agentExecutable ? agentLaunchLine(tab.agentExecutable, tab.sshConnectionId ? 'posix' : desktopOs === 'windows' ? 'powershell' : 'posix', tab.agentArgs ?? []) : null;
    } catch {
      initialInput.current = null;
    }
  }
  const onInitialInputSent = useCallback(() => onPatch(tab.id, { launch: false }), [onPatch, tab.id]);
  const onShell = useCallback(
    (shell: string) => {
      if (tab.sshConnectionId || tab.agentId) return;
      const where = basename(tab.cwd ?? project?.path ?? '');
      onPatch(tab.id, { title: where ? `${basename(shell)} · ${where}` : basename(shell) });
    },
    [onPatch, tab.id, tab.sshConnectionId, tab.agentId, tab.cwd, project?.path],
  );
  return (
    <TerminalView
      variant="tab"
      project={effectiveProject}
      workspaceId={tab.workspaceId}
      sshConnectionId={tab.sshConnectionId ?? null}
      preferredSessionId={tab.sessionId ?? null}
      reuseRunning={false}
      onSessionId={onSessionId}
      onShell={onShell}
      initialInput={initialInput.current}
      onInitialInputSent={onInitialInputSent}
    />
  );
}
