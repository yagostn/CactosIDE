import { useEffect, useRef, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Play, Plug, SquareTerminal } from 'lucide-react';
import { launchNotice, mcpLaunchArgs, releaseMcpLease } from '../../../lib/agent-mcp';
import { autoCheckpoint, autoCheckpointNotice } from '../../../lib/checkpoints';
import { desktopOs } from '../../../lib/platform';
import { runtimeErrorMessage, terminateTerminal, writeTerminal, setTerminalAgent, notifyTerminalAttention } from '../../../lib/runtime';
import { agentDisplayName } from '../../../lib/agent-meta';
import { AgentAvatar } from '../../chat/AgentAvatar';
import { TerminalView } from '../../terminal/TerminalView';
import type { TerminalHandle } from '../../terminal/terminal-output';
import { askConfirm } from '../../shared/dialogs';
import { MenuItem } from '../../shared/Menu';
import { Button } from '../../ui/Button';
import { selectRuntime, useNodeRuntime } from '../canvas-runtime-store';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { parseComments } from '../NodeComments';
import { agentLaunchLine } from '../shell-command';
import { buildAgentCommand } from '../../../lib/agent-command';
import { hostSettings, isEnabled, readAgentSettings } from '../../../lib/agent-settings';
import { projectHostId } from '../../../lib/agent-meta';
import { openInIterm } from '../canvas-backend';

/**
 * Nó de execução real: um PTY independente (shell do sistema) no diretório do projeto/worktree.
 * Com `agent` informado, o mesmo PTY inicia a CLI do agente escolhida — nunca o Chat. Nós restaurados
 * começam PARADOS: reabrir o app não inicia processos sozinho.
 */
export function PtyNode({ id, data, selected, agent }: NodeProps & { agent?: boolean }) {
  const actions = useCanvasActions();
  const runtime = useNodeRuntime(selectRuntime(id));
  const patch = useNodeRuntime((state) => state.patch);
  const start = useNodeRuntime((state) => state.start);
  const stop = useNodeRuntime((state) => state.stop);
  const launched = useRef(new Set<string>());
  const reattach = useRef<string | null>(null);
  const handle = useRef<TerminalHandle | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [mcpNotice, setMcpNotice] = useState<string | null>(null);
  const lease = useRef<string | null>(null);
  const sessionForNotification = useRef<string | null>(null);
  const attentionNotified = useRef(false);
  const releaseLease = () => {
    releaseMcpLease(lease.current);
    lease.current = null;
  };

  const provider = typeof data.provider === 'string' ? data.provider : null;
  const executable = typeof data.executable === 'string' ? data.executable : null;
  const persistedSession = typeof data.terminalSessionId === 'string' ? data.terminalSessionId : null;
  const title = String(data.title ?? (agent ? 'Agente CLI' : 'Terminal'));
  const needsAgent = Boolean(agent) && (!provider || !executable);
  const live = runtime.phase === 'running' || runtime.phase === 'starting';
  const flavor = actions.isRemote ? 'posix' : desktopOs === 'windows' ? 'powershell' : 'posix';

  // Remover o painel apaga os arquivos temporários de MCP da sessão.
  useEffect(() => () => {
    releaseMcpLease(lease.current);
    lease.current = null;
  }, []);

  const beginFresh = () => {
    reattach.current = null;
    start(id);
  };
  const beginReattach = () => {
    reattach.current = persistedSession;
    if (persistedSession) launched.current.add(persistedSession);
    start(id);
  };

  const onSessionId = (sessionId: string | null) => {
    sessionForNotification.current = sessionId;
    if (!sessionId) {
      attentionNotified.current = false;
      releaseLease(); // sessão encerrada: apaga os arquivos temporários de MCP
      if (runtime.phase !== 'idle') stop(id);
      return;
    }
    patch(id, { phase: 'running', sessionId });
    actions.updateNode(id, { data: { terminalSessionId: sessionId } }, { history: false });
    if (agent && provider) void setTerminalAgent(sessionId, provider).catch((caught: unknown) => setMcpNotice(`Notificações do agente indisponíveis: ${String(caught)}`));
    if (agent && executable && !launched.current.has(sessionId)) {
      launched.current.add(sessionId);
      void (async () => {
        try {
          // Mesmas configurações da central de agentes (host, modo de permissão, executável e argumentos).
          const host = hostSettings(readAgentSettings(), actions.isRemote && actions.project ? projectHostId(actions.project.path) : 'local');
          if (provider && !isEnabled(host, provider)) throw new Error(`${agentDisplayName(provider)} está desativado em Configurações → Agentes.`);
          // MCPs do Hub autorizados para este agente/projeto (só no host local; em SSH a entrega ainda não existe).
          // Checkpoint do estado ANTES do agente (só no host local; falha nunca impede o agente de abrir).
          const checkpoint = provider && !actions.isRemote ? await autoCheckpoint(actions.project?.path ?? null, agentDisplayName(provider), provider) : null;
          const mcp = provider ? await mcpLaunchArgs(provider, actions.project?.path ?? null, actions.isRemote) : { args: [], plan: null, lease: null };
          lease.current = mcp.lease;
          setMcpNotice([checkpoint ? autoCheckpointNotice(checkpoint) : null, launchNotice(mcp.plan)].filter(Boolean).join(' ') || null);
          const command = provider ? buildAgentCommand(provider, host, executable, flavor, mcp.args) : null;
          const line = command ? command.line : agentLaunchLine(executable, flavor);
          // Espera o shell de login imprimir o prompt antes de digitar o comando da CLI.
          window.setTimeout(() => void writeTerminal(sessionId, line).catch((caught) => patch(id, { phase: 'error', message: runtimeErrorMessage(caught, 'Não foi possível iniciar a CLI.') })), 450);
        } catch (caught) {
          patch(id, { phase: 'error', message: runtimeErrorMessage(caught, 'Não foi possível iniciar a CLI.') });
        }
      })();
    }
  };

  const copyOutput = async () => {
    const text = handle.current?.readOutput() ?? '';
    if (!text.trim()) return setCopied('sem saída para copiar');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`saída copiada (${text.split('\n').length} linhas)`);
    } catch {
      setCopied('não foi possível copiar');
    }
    window.setTimeout(() => setCopied(null), 3000);
  };

  const terminate = async () => {
    const sessionId = runtime.sessionId;
    if (!sessionId) return;
    const accepted = await askConfirm({ title: `Encerrar a sessão de “${title}”?`, description: 'O shell e qualquer comando ou agente em execução nele serão interrompidos. O painel continua no canvas.', confirmLabel: 'Encerrar sessão', destructive: true });
    if (!accepted) return;
    await terminateTerminal(sessionId).catch(() => undefined);
    stop(id);
  };
  const restart = async () => {
    if (live) {
      const accepted = await askConfirm({ title: `Reiniciar “${title}”?`, description: 'A sessão atual será encerrada e uma nova será aberta.', confirmLabel: 'Reiniciar', destructive: true });
      if (!accepted) return;
      if (runtime.sessionId) await terminateTerminal(runtime.sessionId).catch(() => undefined);
    }
    beginFresh();
  };

  const statusText = runtime.phase === 'running' ? 'ativo' : runtime.phase === 'starting' ? 'iniciando' : runtime.phase === 'error' ? 'erro' : runtime.phase === 'exited' ? 'parado' : 'parado';
  const tone = runtime.phase === 'running' ? 'is-running' : runtime.phase === 'error' ? 'is-error' : runtime.phase === 'starting' ? 'is-running' : 'is-idle';

  return (
    <CanvasNodeFrame
      id={id}
      kind={agent ? 'agent' : 'terminal'}
      title={title}
      selected={Boolean(selected)}
      icon={agent && provider ? <AgentAvatar agentId={provider} size={20} /> : <SquareTerminal size={14} />}
      comments={parseComments(data.comments)}
      status={<><span className={`cx-status-dot ${tone}`} aria-hidden /> {copied ?? `${statusText} · ${actions.hostLabel}`}</>}
      onOpen={{ label: 'Abrir um terminal em aba', run: () => actions.openTool('terminal') }}
      menu={(close) => (
        <>
          <MenuItem disabled={!live} onSelect={() => { close(); void copyOutput(); }}>Copiar saída</MenuItem>
          <MenuItem onSelect={() => { close(); void restart(); }}>Reiniciar sessão…</MenuItem>
          <MenuItem disabled={!live} onSelect={() => { close(); void terminate(); }}>Encerrar sessão…</MenuItem>
          {desktopOs === 'macos' && !actions.isRemote && actions.project && (
            <MenuItem onSelect={() => { close(); void openInIterm(actions.project!.path).catch(() => undefined); }}>Abrir pasta no iTerm2</MenuItem>
          )}
        </>
      )}
    >
      {runtime.phase === 'idle' || (runtime.phase === 'exited' && runtime.run === 0) ? (
        <div className="cv-pty-idle">
          {agent && provider ? <AgentAvatar agentId={provider} size={32} /> : <SquareTerminal size={28} aria-hidden />}
          <strong>{agent ? (provider ? agentDisplayName(provider) : 'Nenhum agente escolhido') : 'Sessão parada'}</strong>
          <p>{needsAgent ? (provider ? 'Escolha novamente a CLI deste agente neste host.' : 'Escolha uma CLI detectada neste host.') : 'Nada foi iniciado automaticamente ao abrir o canvas.'}</p>
          <div className="cv-pty-actions">
            {needsAgent ? (
              <Button variant="primary" size="sm" onClick={() => actions.chooseAgentFor(id)}>Escolher agente</Button>
            ) : (
              <Button variant="primary" size="sm" icon={<Play size={13} />} onClick={beginFresh}>{agent ? 'Iniciar agente' : 'Iniciar terminal'}</Button>
            )}
            {persistedSession && <Button size="sm" icon={<Plug size={13} />} onClick={beginReattach} title="Tenta reconectar à sessão anterior, se ainda estiver ativa">Reconectar</Button>}
          </div>
        </div>
      ) : (
        <TerminalView
          key={`${id}:${runtime.run}`}
          project={actions.project}
          workspaceId={actions.workspace?.id ?? null}
          preferredSessionId={reattach.current}
          reuseRunning={false}
          variant="tab"
          onSessionId={onSessionId}
          onAttentionChange={(attention) => {
            if (!attention) { attentionNotified.current = false; return; }
            if (attentionNotified.current || !agent || !provider || !sessionForNotification.current) return;
            attentionNotified.current = true;
            void notifyTerminalAttention(sessionForNotification.current, provider, crypto.randomUUID())
              .catch((caught: unknown) => setMcpNotice(`Notificação de aprovação indisponível: ${String(caught)}`));
          }}
          onTerminal={(next) => { handle.current = next; }}
          banner={mcpNotice ? <div className="cx-terminal-banner" role="status"><span>{mcpNotice}</span><button type="button" aria-label="Dispensar aviso" onClick={() => setMcpNotice(null)}>×</button></div> : null}
        />
      )}
      {runtime.phase === 'error' && runtime.message && <p role="alert" className="cv-pty-error">{runtime.message}</p>}
    </CanvasNodeFrame>
  );
}

export const AgentCliNode = (props: NodeProps) => <PtyNode {...props} agent />;
export const TerminalNode = (props: NodeProps) => <PtyNode {...props} />;
