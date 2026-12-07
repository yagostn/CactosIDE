import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { enableGpuRenderer } from '../../components/terminal/terminal-renderer';
import { createAgentLoginTerminal, resizeTerminal, takeTerminalBuffer, terminateTerminal, writeTerminal } from '../../lib/runtime';

/** Login oficial do CLI em PTY local, sem exigir que o usuário tenha criado um projeto. */
export function AgentLoginTerminal({ id, name, onDone, onClose }: { id: string; name: string; onDone: () => void; onClose: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const [error, setError] = useState('');
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (!container.current) return;
    const terminal = new Terminal({ cursorBlink: true, fontFamily: 'Menlo, Consolas, monospace', fontSize: 13, theme: { background: '#0b0d0e', foreground: '#e6e9e8' } });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(container.current);
    enableGpuRenderer(terminal);
    try { fit.fit(); } catch { /* o ResizeObserver tentará novamente */ }
    let disposed = false;
    let active = false;
    let sessionId: string | null = null;
    const earlyExits = new Map<string, number | null>();
    let stopOutput: (() => void) | undefined;
    let stopExit: (() => void) | undefined;
    const finish = (code: number | null) => {
      active = false;
      setFinished(true);
      if (code !== 0) setError('O login foi interrompido ou falhou. Verifique a mensagem acima.');
      onDoneRef.current();
    };
    const observer = new ResizeObserver(() => {
      if (disposed) return;
      try { fit.fit(); } catch { return; }
      if (sessionId) void resizeTerminal(sessionId, terminal.rows, terminal.cols);
    });
    observer.observe(container.current);
    const start = async () => {
      try {
        stopOutput = await listen<{ sessionId: string; data: string }>('terminal-output', ({ payload }) => {
          if (payload.sessionId === sessionId) terminal.write(payload.data);
        });
        stopExit = await listen<{ sessionId: string; code: number | null }>('terminal-exit', ({ payload }) => {
          if (!sessionId) { earlyExits.set(payload.sessionId, payload.code); return; }
          if (payload.sessionId === sessionId) finish(payload.code);
        });
        if (disposed) return;
        const session = await createAgentLoginTerminal(id, Math.max(terminal.rows, 10), Math.max(terminal.cols, 40));
        sessionId = session.id;
        active = true;
        if (earlyExits.has(session.id)) finish(earlyExits.get(session.id) ?? null);
        if (disposed) { await terminateTerminal(session.id); return; }
        const buffered = await takeTerminalBuffer(session.id).catch(() => '');
        if (buffered) terminal.write(buffered);
        terminal.onData((data) => { if (sessionId) void writeTerminal(sessionId, data); });
        terminal.focus();
      } catch (caught) {
        if (!disposed) setError(caught instanceof Error ? caught.message : String(caught));
      }
    };
    void start();
    return () => {
      disposed = true;
      observer.disconnect();
      stopOutput?.();
      stopExit?.();
      if (active && sessionId) void terminateTerminal(sessionId);
      terminal.dispose();
    };
  }, [id]);

  return <div className="fr-login-overlay" role="dialog" aria-modal="true" aria-label={`Conectar ${name}`}>
    <div className="fr-login-dialog">
      <div className="fr-login-head"><strong>Conectar {name}</strong><button type="button" className="fr-btn fr-btn--ghost" onClick={onClose}>{finished ? 'Fechar' : 'Cancelar'}</button></div>
      <p className="fr-muted">Autenticação oficial do CLI. Conclua as etapas no terminal ou no navegador que ele abrir.</p>
      <div ref={container} className="fr-login-terminal" />
      {error && <p role="alert" className="fr-error">{error}</p>}
      {finished && <button type="button" className="fr-btn fr-btn--primary" onClick={() => onDoneRef.current()}>Verificar conexão</button>}
    </div>
  </div>;
}
