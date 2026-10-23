import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { Project } from '@workflow-ide/shared-types';
import { createTerminal, isTauriRuntime, resizeTerminal, terminateTerminal, writeTerminal } from '../lib/runtime';

type TerminalPaneProps = { project: Project | null };
type TerminalOutput = { sessionId: string; data: string };

export function TerminalPane({ project }: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const sessionRef = useRef<string | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Aguardando projeto');

  useEffect(() => {
    if (!containerRef.current || !project) {
      setStatus(project ? 'Terminal indisponível' : 'Adicione um projeto para abrir um terminal');
      return;
    }
    if (!isTauriRuntime) {
      setStatus('Disponível na janela Tauri');
      return;
    }
    const terminal = new Terminal({ convertEol: true, cursorBlink: true, fontSize: 12, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', theme: { background: '#0b0e12', foreground: '#d9dee5', cursor: '#51c98a' } });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(containerRef.current);
    fit.fit();
    terminalRef.current = terminal;
    setStatus('Iniciando shell…');
    let disposed = false;
    let unlistenOutput: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    const start = async () => {
      try {
        const session = await createTerminal(project.path, terminal.rows, terminal.cols);
        if (disposed) { await terminateTerminal(session.id); return; }
        sessionRef.current = session.id;
        setStatus(session.shell);
        unlistenOutput = await listen<TerminalOutput>('terminal-output', (event) => { if (event.payload.sessionId === session.id) terminal.write(event.payload.data); });
        unlistenExit = await listen<TerminalOutput>('terminal-exit', (event) => { if (event.payload.sessionId === session.id) setStatus('Encerrado'); });
        terminal.onData((data) => { void writeTerminal(session.id, data); });
        terminal.onResize(({ rows, cols }) => { void resizeTerminal(session.id, rows, cols); });
        await resizeTerminal(session.id, terminal.rows, terminal.cols);
        terminal.focus();
      } catch (caught: unknown) {
        setError(caught instanceof Error ? caught.message : 'Não foi possível abrir o terminal.');
        setStatus('Erro');
      }
    };
    void start();
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(containerRef.current);
    return () => { disposed = true; observer.disconnect(); unlistenOutput?.(); unlistenExit?.(); if (sessionRef.current) void terminateTerminal(sessionRef.current); terminal.dispose(); terminalRef.current = null; sessionRef.current = null; };
  }, [project]);

  return <section className="terminal-panel"><header className="terminal-toolbar"><span className="status-dot green" />{status}<span className="status-spacer" />{error && <span className="terminal-error">{error}</span>}</header><div className="terminal-frame" ref={containerRef} /></section>;
}
