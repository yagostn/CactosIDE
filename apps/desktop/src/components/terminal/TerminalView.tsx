import { useEffect, useRef, useState } from 'react';
import { bufferToText, type TerminalHandle } from './terminal-output';
import { listen } from '@tauri-apps/api/event';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { Project } from '@cactos-ide/shared-types';
import { attachTerminal, createSshTerminal, createTerminal, isTauriRuntime, listTerminals, resizeTerminal, takeTerminalBuffer, terminateTerminal, type TerminalRecord, writeTerminal } from '../../lib/runtime';
import { isMac } from '../../lib/platform';
import { openAppLink } from '../../lib/app-links';
import { createLinkProvider } from './terminal-links';
import { MIN_TERMINAL_CONTRAST, readTerminalPreferences, resolveTerminalTheme } from '../../lib/terminal-theme';
import { terminalStatusTone } from '../../lib/terminal-status';
import { TerminalToolbar } from './TerminalToolbar';
import { TerminalMediaControls } from './TerminalMediaControls';
import { useTerminalMedia } from './use-terminal-media';
import { desktopOs } from '../../lib/platform';
import { X } from 'lucide-react';

export type TerminalViewProps = {
  project: Project | null;
  workspaceId?: string | null;
  sshConnectionId?: string | null;
  preferredSessionId?: string | null;
  reuseRunning?: boolean;
  /** 'tab' = apenas o PTY e uma barra mínima; 'panel' = painel lateral com histórico. */
  variant?: 'tab' | 'panel';
  /** Faixa informativa entre a barra e o terminal (ex.: MCPs disponibilizados ao agente). */
  banner?: React.ReactNode;
  onSessionId?: (sessionId: string | null) => void;
  onShell?: (shell: string) => void;
  /** Entrega (e retira ao desmontar) um identificador para ler o texto da saída, ex.: "Copiar saída". */
  onTerminal?: (handle: TerminalHandle | null) => void;
  /** Texto digitado no shell só quando ESTE componente cria um PTY novo (ex.: linha que inicia um agente CLI). */
  initialInput?: string | null;
  onInitialInputSent?: () => void;
};
/** O FitAddon lança quando o renderer ainda não mediu a célula (contêiner oculto ou recém-criado). */
function safeFit(fit: FitAddon) {
  try {
    fit.fit();
  } catch {
    // Tenta de novo no próximo resize/layout.
  }
}

type TerminalOutput = { sessionId: string; data: string };
type TerminalExit = { sessionId: string; code: number | null };

export function TerminalView({ project, workspaceId = null, sshConnectionId = null, preferredSessionId = null, reuseRunning = true, variant = 'panel', onSessionId, onShell, onTerminal, initialInput = null, onInitialInputSent, banner }: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const sessionRef = useRef<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Aguardando projeto');
  const [shell, setShell] = useState('');
  const [records, setRecords] = useState<TerminalRecord[]>([]);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [background, setBackground] = useState(() => resolveTerminalTheme(readTerminalPreferences()).background ?? '#0a0b0d');
  const onSessionIdRef = useRef(onSessionId);
  const onShellRef = useRef(onShell);
  const onTerminalRef = useRef(onTerminal);
  const initialInputRef = useRef(initialInput);
  const onInitialInputSentRef = useRef(onInitialInputSent);
  initialInputRef.current = initialInput;
  onInitialInputSentRef.current = onInitialInputSent;
  const projectPath = project?.path ?? null;
  const remoteTerminal = Boolean(sshConnectionId || projectPath?.startsWith('ssh://'));
  const hasTarget = Boolean(projectPath || sshConnectionId);

  const media = useTerminalMedia({ sessionRef, projectPath, remote: remoteTerminal, flavor: remoteTerminal || desktopOs !== 'windows' ? 'posix' : 'powershell' });
  // O handler de teclas do xterm é criado uma vez: lê sempre a versão mais recente.
  const mediaRef = useRef(media);
  mediaRef.current = media;

  useEffect(() => { onSessionIdRef.current = onSessionId; onShellRef.current = onShell; onTerminalRef.current = onTerminal; }, [onSessionId, onShell, onTerminal]);

  useEffect(() => {
    const terminalProjectPath = sshConnectionId ? `ssh://${sshConnectionId}` : projectPath;
    if (!terminalProjectPath || variant === 'tab') { setRecords([]); return; }
    void listTerminals(terminalProjectPath, workspaceId).then(setRecords).catch(() => setRecords([]));
  }, [projectPath, sshConnectionId, workspaceId, variant]);

  useEffect(() => {
    if (!containerRef.current || !hasTarget) {
      setStatus(hasTarget ? 'Terminal indisponível' : 'Adicione um projeto ou conexão SSH para abrir um terminal');
      return;
    }
    if (!isTauriRuntime) {
      setStatus('Disponível na janela Tauri');
      return;
    }
    const preferences = readTerminalPreferences();
    const terminal = new Terminal({
      convertEol: true,
      cursorBlink: preferences.cursorBlink,
      fontSize: preferences.fontSize,
      lineHeight: preferences.lineHeight,
      fontFamily: preferences.fontFamily,
      minimumContrastRatio: MIN_TERMINAL_CONTRAST,
      scrollback: preferences.scrollback,
      theme: resolveTerminalTheme(preferences),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(containerRef.current);
    // URLs clicáveis (http/https) abrem no navegador padrão do sistema.
    terminal.registerLinkProvider(createLinkProvider(terminal, (url) => void openAppLink(url).catch(() => undefined)));
    safeFit(fit);
    // Carrega já a fonte de ícones (Powerline/Nerd Font) para o prompt não aparecer com quadrados no 1º desenho.
    void document.fonts?.load(`${preferences.fontSize}px "Symbols Nerd Font Mono"`, '\ue0b0\uf418').then(() => { if (terminalRef.current === terminal) { safeFit(fit); terminal.refresh(0, terminal.rows - 1); } }).catch(() => undefined);
    terminalRef.current = terminal;
    onTerminalRef.current?.({ readOutput: () => bufferToText(terminal.buffer.active.length, (index) => terminal.buffer.active.getLine(index)) });
    setStatus('Iniciando shell…');
    let disposed = false;
    let unlistenOutput: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;

    // Copiar/colar no padrão de cada SO: ⌘C/⌘V no macOS, Ctrl+Shift+C/V nos demais.
    // Ctrl+C sem Shift continua enviando SIGINT ao processo.
    terminal.attachCustomKeyEventHandler((event) => {
      // Atalho para falar (configurável em Voz e Mídia): consome o evento e não chega ao shell/agente.
      if (mediaRef.current.onKey(event)) return false;
      if (event.type !== 'keydown') return true;
      const copy = isMac ? event.metaKey && event.key === 'c' : event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'c';
      const paste = isMac ? event.metaKey && event.key === 'v' : event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'v';
      if (copy && terminal.hasSelection()) {
        void navigator.clipboard?.writeText(terminal.getSelection());
        return false;
      }
      if (paste) {
        // Imagem na área de transferência vira arquivo + caminho digitado; texto cola normalmente.
        void mediaRef.current.pasteImage().then((handled) => (handled ? undefined : navigator.clipboard?.readText().then((text) => text && terminal.paste(text))));
        return false;
      }
      return true;
    });

    const start = async () => {
      try {
        const terminalProjectPath = sshConnectionId ? `ssh://${sshConnectionId}` : projectPath!;
        const terminalRecords = await listTerminals(terminalProjectPath, workspaceId);
        const existing = preferredSessionId
          ? terminalRecords.find((record) => record.id === preferredSessionId && record.status === 'running')
          : reuseRunning ? terminalRecords.find((record) => record.status === 'running') : undefined;
        let session;
        let created = false;
        try {
          session = existing ? await attachTerminal(existing.id) : null;
        } catch {
          session = null;
        }
        if (!session) {
          created = true;
          session = sshConnectionId
            ? await createSshTerminal(sshConnectionId, terminal.rows, terminal.cols, workspaceId)
            : await createTerminal(projectPath!, terminal.rows, terminal.cols, workspaceId);
        }
        if (disposed) { if (created) await terminateTerminal(session.id); return; }
        sessionRef.current = session.id;
        setSessionId(session.id);
        onSessionIdRef.current?.(session.id);
        setStatus(session.shell);
        setShell(session.shell);
        onShellRef.current?.(session.shell);
        if (variant === 'panel') void listTerminals(terminalProjectPath, workspaceId).then(setRecords).catch(() => undefined);
        unlistenOutput = await listen<TerminalOutput>('terminal-output', (event) => { if (event.payload.sessionId === session.id) terminal.write(event.payload.data); });
        unlistenExit = await listen<TerminalExit>('terminal-exit', (event) => {
          if (event.payload.sessionId !== session.id) return;
          const { code } = event.payload;
          setStatus(code === null ? 'Encerrado · código indisponível' : `Encerrado · código ${code}`);
          sessionRef.current = null;
          setSessionId(null);
          onSessionIdRef.current?.(null);
          if (variant === 'panel') void listTerminals(terminalProjectPath, workspaceId).then(setRecords).catch(() => undefined);
        });
        if (disposed) { unlistenOutput(); unlistenExit(); return; }
        const replay = await takeTerminalBuffer(session.id);
        if (replay) terminal.write(replay);
        terminal.onData((data) => { void writeTerminal(session.id, data); });
        terminal.onResize(({ rows, cols }) => { void resizeTerminal(session.id, rows, cols); });
        await resizeTerminal(session.id, terminal.rows, terminal.cols);
        terminal.focus();
        const input = initialInputRef.current;
        if (created && input) {
          // O shell de login precisa imprimir o prompt antes de receber a linha que inicia o agente.
          initialInputRef.current = null; // reconectar depois abre só o shell, sem reiniciar o agente
          onInitialInputSentRef.current?.();
          window.setTimeout(() => { if (!disposed) void writeTerminal(session.id, input).catch(() => undefined); }, 450);
        }
      } catch (caught: unknown) {
        setError(caught instanceof Error ? caught.message : typeof caught === 'string' ? caught : 'Não foi possível abrir o terminal.');
        setStatus('Erro');
      }
    };
    void start();

    const fitTerminal = () => {
      if (!containerRef.current || containerRef.current.clientWidth === 0 || containerRef.current.clientHeight === 0) return;
      requestAnimationFrame(() => {
        if (disposed) return;
        safeFit(fit);
        if (sessionRef.current) void resizeTerminal(sessionRef.current, terminal.rows, terminal.cols);
      });
    };
    const applyPreferences = () => {
      const next = readTerminalPreferences();
      const theme = resolveTerminalTheme(next);
      terminal.options.theme = theme;
      terminal.options.fontSize = next.fontSize;
      terminal.options.lineHeight = next.lineHeight;
      terminal.options.fontFamily = next.fontFamily;
      terminal.options.cursorBlink = next.cursorBlink;
      terminal.options.scrollback = next.scrollback;
      setBackground(theme.background ?? '#0a0b0d');
      fitTerminal();
    };
    const observer = new ResizeObserver(fitTerminal);
    observer.observe(containerRef.current);
    window.addEventListener('cactos-ide:layout-changed', fitTerminal);
    window.addEventListener('cactos-ide:preferences', applyPreferences);
    return () => {
      disposed = true;
      observer.disconnect();
      window.removeEventListener('cactos-ide:layout-changed', fitTerminal);
      window.removeEventListener('cactos-ide:preferences', applyPreferences);
      unlistenOutput?.();
      unlistenExit?.();
      onTerminalRef.current?.(null);
      terminal.dispose();
      terminalRef.current = null;
      sessionRef.current = null;
      setSessionId(null);
    };
    // preferredSessionId e callbacks são lidos apenas ao iniciar a sessão.
  }, [projectPath, sshConnectionId, workspaceId, reconnectAttempt, reuseRunning, hasTarget, variant]);

  const ended = !sessionId && (status.startsWith('Encerrado') || status === 'Erro');
  const reconnect = () => { setError(''); setStatus('Reconectando…'); setReconnectAttempt((attempt) => attempt + 1); };
  const terminate = () => {
    const activeSessionId = sessionRef.current;
    if (!activeSessionId) return;
    void terminateTerminal(activeSessionId).then(() => { setStatus('Encerrando…'); setSessionId(null); onSessionIdRef.current?.(null); });
  };

  return (
    <section className={`terminal-panel cx-terminal cx-terminal--${variant}`} style={{ ['--terminal-bg' as string]: background }}>
      <TerminalToolbar
        variant={variant}
        status={status}
        tone={terminalStatusTone(status, Boolean(sessionId), Boolean(error))}
        shell={shell}
        cwd={projectPath ?? undefined}
        error={error}
        live={Boolean(sessionId)}
        canRestart={ended && (variant === 'tab' || remoteTerminal)}
        records={records}
        onRestart={reconnect}
        onTerminate={terminate}
        onClear={() => terminalRef.current?.clear()}
        actions={isTauriRuntime ? <TerminalMediaControls media={media} /> : null}
      />
      {banner}
      {media.message && (
        <div className="cx-terminal-banner" role={media.message.kind === 'error' ? 'alert' : 'status'}>
          <span>{media.message.text}</span>
          <button type="button" aria-label="Dispensar aviso" onClick={media.dismiss}><X size={12} aria-hidden /></button>
        </div>
      )}
      <div className="terminal-frame cx-terminal-frame" ref={containerRef} />
    </section>
  );
}
