import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { basename } from '../../lib/agent-meta';
import { launchNotice, mcpLaunchArgs, releaseMcpLease } from '../../lib/agent-mcp';
import { autoCheckpoint, autoCheckpointNotice } from '../../lib/checkpoints';
import { agentDisplayName } from '../../lib/agent-meta';
import { desktopOs } from '../../lib/platform';
import { isTauriRuntime } from '../../lib/runtime';
import { setTerminalAgent, notifyTerminalAttention } from '../../lib/runtime';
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
  const lease = useRef<string | null>(null);
  const releaseLease = useCallback(() => {
    releaseMcpLease(lease.current);
    lease.current = null;
  }, []);
  // Fechar a aba apaga os arquivos temporários de MCP da sessão.
  useEffect(() => releaseLease, [releaseLease]);
  const onSessionId = useCallback(
    (sessionId: string | null) => {
      sessionForNotification.current = sessionId;
      if (!sessionId) attentionNotified.current = false;
      if (sessionId === null) releaseLease(); // o PTY terminou: o arquivo temporário com segredos não deve sobrar
      onPatch(tab.id, { sessionId, live: sessionId !== null });
    },
    [onPatch, tab.id, releaseLease],
  );
  // Aba de agente: a linha que inicia a CLI só existe enquanto `launch` está ligado (clique explícito) e é
  // calculada uma vez; abas restauradas nunca reiniciam o agente sozinhas.
  const flavor = tab.sshConnectionId ? 'posix' : desktopOs === 'windows' ? 'powershell' : 'posix';
  // No desktop local, a linha leva os MCPs do Hub autorizados para este agente/projeto (preparados pelo backend).
  const needsMcp = isTauriRuntime && Boolean(tab.launch && tab.agentExecutable && tab.agentId && !tab.sshConnectionId);
  const initialInput = useRef<string | null | undefined>(undefined);
  const [ready, setReady] = useState(!needsMcp);
  const [notice, setNotice] = useState<string | null>(null);
  const attentionNotified = useRef(false);
  const sessionForNotification = useRef(tab.sessionId);
  const detectedAgentId = useRef(tab.agentId);
  useEffect(() => { detectedAgentId.current = tab.agentId; }, [tab.agentId]);
  useEffect(() => {
    if (!tab.sessionId || !tab.agentId) return;
    void setTerminalAgent(tab.sessionId, tab.agentId).catch((error: unknown) => setNotice(`Notificações do agente indisponíveis: ${String(error)}`));
  }, [tab.sessionId, tab.agentId]);
  const started = useRef(false);
  if (!needsMcp && initialInput.current === undefined) {
    try {
      initialInput.current = tab.prefill ?? (tab.launch && tab.agentExecutable ? agentLaunchLine(tab.agentExecutable, flavor, tab.agentArgs ?? []) : null);
    } catch {
      initialInput.current = null;
    }
  }
  useEffect(() => {
    if (!needsMcp || started.current) return;
    started.current = true;
    // Primeiro o checkpoint (estado ANTES do agente), depois os MCPs; nenhum dos dois impede o agente de abrir.
    void autoCheckpoint(project?.path ?? null, agentDisplayName(tab.agentId as string), tab.agentId as string).then(async (checkpoint) => ({ checkpoint, launch: await mcpLaunchArgs(tab.agentId as string, project?.path ?? null) })).then(({ checkpoint, launch: { args, plan, lease: leaseId } }) => {
      lease.current = leaseId;
      try {
        initialInput.current = agentLaunchLine(tab.agentExecutable as string, flavor, [...(tab.agentArgs ?? []), ...args]);
      } catch {
        initialInput.current = null;
      }
      setNotice([autoCheckpointNotice(checkpoint), launchNotice(plan)].filter(Boolean).join(' ') || null);
      setReady(true);
    });
  }, [needsMcp, tab.agentId, tab.agentExecutable, tab.agentArgs, project?.path, flavor]);
  const onInitialInputSent = useCallback(() => onPatch(tab.id, { launch: false }), [onPatch, tab.id]);
  const onShell = useCallback(
    (shell: string) => {
      if (tab.sshConnectionId || tab.agentId) return;
      const where = basename(tab.cwd ?? project?.path ?? '');
      onPatch(tab.id, { title: where ? `${basename(shell)} · ${where}` : basename(shell) });
    },
    [onPatch, tab.id, tab.sshConnectionId, tab.agentId, tab.cwd, project?.path],
  );
  const onAgentDetected = useCallback((agentId: string) => {
    if (tab.agentId) return;
    detectedAgentId.current = agentId;
    const where = basename(tab.cwd ?? project?.path ?? '');
    const name = agentDisplayName(agentId);
    onPatch(tab.id, { agentId, title: where ? `${name} · ${where}` : name });
  }, [onPatch, tab.id, tab.agentId, tab.cwd, project?.path]);
  const onAttentionChange = useCallback((attention: boolean) => {
    onPatch(tab.id, { attention });
    if (!attention) { attentionNotified.current = false; return; }
    const agentId = detectedAgentId.current;
    const sessionId = sessionForNotification.current;
    if (attentionNotified.current || !agentId || !sessionId) return;
    attentionNotified.current = true;
    void notifyTerminalAttention(sessionId, agentId, crypto.randomUUID())
      .catch((error: unknown) => setNotice(`Notificação de aprovação indisponível: ${String(error)}`));
  }, [onPatch, tab.id]);
  const busy = useRef(false);
  const onBusyChange = useCallback((value: boolean) => {
    if (busy.current === value) return;
    busy.current = value;
    onPatch(tab.id, { busy: value });
  }, [onPatch, tab.id]);
  if (!ready) return <div className="terminal-launching" role="status">Preparando o agente…</div>;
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
      onAgentDetected={onAgentDetected}
      onAttentionChange={onAttentionChange}
      onBusyChange={onBusyChange}
      initialInput={initialInput.current}
      banner={notice ? <div className="cx-terminal-banner" role="status"><span>{notice}</span><button type="button" aria-label="Dispensar aviso" onClick={() => setNotice(null)}><X size={12} aria-hidden /></button></div> : null}
      onInitialInputSent={onInitialInputSent}
    />
  );
}
