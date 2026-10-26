import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { Project } from '@cactos-ide/shared-types';
import { readStoredPreferences } from '../lib/preferences-storage';
import { createTerminal, isTauriRuntime, listTerminals, resizeTerminal, terminateTerminal, type TerminalRecord, writeTerminal } from '../lib/runtime';

type TerminalPaneProps = { project: Project | null };
type TerminalOutput = { sessionId: string; data: string };

export function TerminalPane({ project }: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const sessionRef = useRef<string | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Aguardando projeto');
  const [records, setRecords] = useState<TerminalRecord[]>([]);

  useEffect(() => {
    if (!project) { setRecords([]); return; }
    void listTerminals(project.path).then(setRecords).catch(() => setRecords([]));
  }, [project?.path]);

  useEffect(() => {
    if (!containerRef.current || !project) {
      setStatus(project ? 'Terminal indisponível' : 'Adicione um projeto para abrir um terminal');
      return;
    }
    if (!isTauriRuntime) {
      setStatus('Disponível na janela Tauri');
      return;
    }
    const preferences = readTerminalPreferences();
    const styles = getComputedStyle(document.documentElement);
    const terminal = new Terminal({ convertEol: true, cursorBlink: true, fontSize: 12, fontFamily: preferences.fontFamily, scrollback: preferences.scrollback, theme: { background: styles.getPropertyValue('--background').trim() || '#0b0e12', foreground: styles.getPropertyValue('--foreground').trim() || '#d9dee5', cursor: styles.getPropertyValue('--primary').trim() || '#51c98a' } });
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
        void listTerminals(project.path).then(setRecords).catch(() => undefined);
        unlistenOutput = await listen<TerminalOutput>('terminal-output', (event) => { if (event.payload.sessionId === session.id) terminal.write(event.payload.data); });
        unlistenExit = await listen<TerminalOutput>('terminal-exit', (event) => { if (event.payload.sessionId === session.id) { setStatus('Encerrado'); void listTerminals(project.path).then(setRecords).catch(() => undefined); } });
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
    const fitTerminal = () => {
      if (!containerRef.current || containerRef.current.clientWidth === 0 || containerRef.current.clientHeight === 0) return;
      requestAnimationFrame(() => {
        if (disposed) return;
        fit.fit();
        if (sessionRef.current) void resizeTerminal(sessionRef.current, terminal.rows, terminal.cols);
      });
    };
    const observer = new ResizeObserver(fitTerminal);
    observer.observe(containerRef.current);
    window.addEventListener('cactos-ide:layout-changed', fitTerminal);
    return () => { disposed = true; observer.disconnect(); window.removeEventListener('cactos-ide:layout-changed', fitTerminal); unlistenOutput?.(); unlistenExit?.(); if (sessionRef.current) void terminateTerminal(sessionRef.current); terminal.dispose(); terminalRef.current = null; sessionRef.current = null; };
  }, [project]);

  return <section className="terminal-panel"><header className="terminal-toolbar"><span className="status-dot green" />{status}<span className="status-spacer" />{error && <span className="terminal-error">{error}</span>}<details className="terminal-history"><summary>Histórico · {records.length}</summary><div className="terminal-history-list">{records.slice(0, 6).map((record) => <div className="terminal-history-item" key={record.id}><span>{record.shell}</span><span className={`terminal-record-status ${record.status}`}>{terminalStatusLabel(record.status)}</span></div>)}{records.length === 0 && <span className="muted-text">Nenhuma sessão persistida.</span>}</div></details></header><div className="terminal-frame" ref={containerRef} /></section>;
}

function readTerminalPreferences(): { fontFamily: string; scrollback: number } {
  try {
    const preferences = JSON.parse(readStoredPreferences() ?? '{}') as Record<string, unknown>;
    const font = typeof preferences.terminalFont === 'string' ? preferences.terminalFont : 'Geist Mono';
    return {
      fontFamily: font === 'SF Mono' ? 'SFMono-Regular, Menlo, monospace' : font === 'JetBrains Mono' ? 'JetBrains Mono, monospace' : font === 'Menlo' ? 'Menlo, monospace' : 'Geist Mono, monospace',
      scrollback: typeof preferences.scrollback === 'number' ? preferences.scrollback : 5000,
    };
  } catch {
    return { fontFamily: 'Geist Mono, monospace', scrollback: 5000 };
  }
}

function terminalStatusLabel(status: string): string {
  return { running: 'em execução', exited: 'encerrado', terminated: 'interrompido', interrupted: 'interrompido ao fechar' }[status] ?? status;
}
