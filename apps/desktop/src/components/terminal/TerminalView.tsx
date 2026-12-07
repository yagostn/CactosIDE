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
import { useTerminalMedia } from './use-terminal-media';
import { desktopOs } from '../../lib/platform';
import { Camera, Eraser, ImagePlus, Mic, RotateCcw, Square, X } from 'lucide-react';
import { ContextMenu } from '../shared/ContextMenu';
import { MenuItem, MenuSeparator } from '../shared/Menu';
import { detectCliAgent, detectCliAttention, detectCliBusy } from './cli-agent-detection';
import { enableGpuRenderer } from './terminal-renderer';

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
  onAgentDetected?: (agentId: string) => void;
  onAttentionChange?: (attention: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  /** Dimensões atuais do grid de células do xterm, atualizadas após cada ajuste. */
  onDimensionsChange?: (rows: number, cols: number) => void;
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

/** As abas de terminal seguem o fundo preto do Orca; o painel lateral respeita o tema escolhido. */
function terminalThemeForVariant(preferences: ReturnType<typeof readTerminalPreferences>, variant: 'tab' | 'panel') {
  if (variant !== 'tab') return resolveTerminalTheme(preferences);
  return { ...resolveTerminalTheme({ ...preferences, theme: 'black' }), background: '#000000', cursorAccent: '#000000' };
}

type TerminalOutput = { sessionId: string; data: string };
type TerminalExit = { sessionId: string; code: number | null };

export function TerminalView({ project, workspaceId = null, sshConnectionId = null, preferredSessionId = null, reuseRunning = true, variant = 'panel', onSessionId, onShell, onAgentDetected, onAttentionChange, onBusyChange, onDimensionsChange, onTerminal, initialInput = null, onInitialInputSent, banner }: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const sessionRef = useRef<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Aguardando projeto');
  const [, setShell] = useState('');
  const [, setRecords] = useState<TerminalRecord[]>([]);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [background, setBackground] = useState(() => terminalThemeForVariant(readTerminalPreferences(), variant).background ?? '#000000');
  const onSessionIdRef = useRef(onSessionId);
  const onShellRef = useRef(onShell);
  const onAgentDetectedRef = useRef(onAgentDetected);
  const onAttentionChangeRef = useRef(onAttentionChange);
  const onBusyChangeRef = useRef(onBusyChange);
  useEffect(() => { onBusyChangeRef.current = onBusyChange; }, [onBusyChange]);
  const onDimensionsChangeRef = useRef(onDimensionsChange);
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

  useEffect(() => { onSessionIdRef.current = onSessionId; onShellRef.current = onShell; onAgentDetectedRef.current = onAgentDetected; onAttentionChangeRef.current = onAttentionChange; onDimensionsChangeRef.current = onDimensionsChange; onTerminalRef.current = onTerminal; }, [onSessionId, onShell, onAgentDetected, onAttentionChange, onDimensionsChange, onTerminal]);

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
      cursorBlink: preferences.cursorBlink,
      fontSize: preferences.fontSize,
      lineHeight: preferences.lineHeight,
      letterSpacing: 0,
      fontWeight: '400',
      fontFamily: preferences.fontFamily,
      customGlyphs: true,
      minimumContrastRatio: MIN_TERMINAL_CONTRAST,
      scrollback: preferences.scrollback,
      theme: terminalThemeForVariant(preferences, variant),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(containerRef.current);
    enableGpuRenderer(terminal);
    // URLs clicáveis (http/https) abrem no navegador padrão do sistema.
    terminal.registerLinkProvider(createLinkProvider(terminal, (url) => void openAppLink(url).catch(() => undefined)));
    terminalRef.current = terminal;
    safeFit(fit);
    // Carrega já a fonte de ícones (Powerline/Nerd Font) para o prompt não aparecer com quadrados no 1º desenho.
    void document.fonts?.load(`${preferences.fontSize}px "Symbols Nerd Font Mono"`, '\ue0b0\uf418').then(() => {
      if (terminalRef.current !== terminal) return;
      // xterm may have populated its canvas atlas with tofu before the async
      // WebView font finished loading. Changing the family forces a fresh atlas.
      terminal.options.fontFamily = 'monospace';
      requestAnimationFrame(() => {
        if (terminalRef.current !== terminal) return;
        terminal.options.fontFamily = preferences.fontFamily;
        safeFit(fit);
        // A troca da fonte pode mudar o número de colunas sem redimensionar o contêiner.
        // Sincroniza a PTY explicitamente para CLIs de tela cheia não manterem um layout antigo.
        if (sessionRef.current) void resizeTerminal(sessionRef.current, terminal.rows, terminal.cols);
        terminal.refresh(0, terminal.rows - 1);
      });
    }).catch(() => undefined);
    onTerminalRef.current?.({ readOutput: () => bufferToText(terminal.buffer.active.length, (index) => terminal.buffer.active.getLine(index)) });
    setStatus('Iniciando shell…');
    let disposed = false;
    let unlistenOutput: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    let detectedAgent = false;
    const inspectAgentBanner = () => {
      if (variant !== 'tab') return;
      const lineCount = Math.min(terminal.buffer.active.length, Math.max(35, terminal.rows));
      const firstLine = terminal.buffer.active.length - lineCount;
      const lines = Array.from({ length: lineCount }, (_, index) => terminal.buffer.active.getLine(firstLine + index)?.translateToString().trim() ?? '');
      const screen = lines.join('\n');
      if (!detectedAgent) {
        const agentId = detectCliAgent(screen);
        if (agentId) { detectedAgent = true; onAgentDetectedRef.current?.(agentId); }
      }
      onAttentionChangeRef.current?.(detectCliAttention(screen));
      onBusyChangeRef.current?.(detectCliBusy(screen));
    };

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
        unlistenOutput = await listen<TerminalOutput>('terminal-output', (event) => { if (event.payload.sessionId === session.id) terminal.write(event.payload.data, inspectAgentBanner); });
        unlistenExit = await listen<TerminalExit>('terminal-exit', (event) => {
          if (event.payload.sessionId !== session.id) return;
          const { code } = event.payload;
          setStatus(code === null ? 'Encerrado · código indisponível' : `Encerrado · código ${code}`);
          sessionRef.current = null;
          setSessionId(null);
          onSessionIdRef.current?.(null);
          onAttentionChangeRef.current?.(false);
          onBusyChangeRef.current?.(false);
          if (variant === 'panel') void listTerminals(terminalProjectPath, workspaceId).then(setRecords).catch(() => undefined);
        });
        if (disposed) { unlistenOutput(); unlistenExit(); return; }
        const replay = await takeTerminalBuffer(session.id);
        if (replay) terminal.write(replay, inspectAgentBanner);
        terminal.onData((data) => { void writeTerminal(session.id, data); });
        terminal.onResize(({ rows, cols }) => {
          onDimensionsChangeRef.current?.(rows, cols);
          void resizeTerminal(session.id, rows, cols);
        });
        // O xterm pode abrir enquanto a aba ainda está terminando o layout. Nesse caso o
        // primeiro fit mantém 24x80 e CLIs de tela cheia desenham só nessa área menor.
        // Refaz o fit depois que o PTY está pronto e envia as dimensões finais antes de lançar o agente.
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        safeFit(fit);
        onDimensionsChangeRef.current?.(terminal.rows, terminal.cols);
        await resizeTerminal(session.id, terminal.rows, terminal.cols);
        terminal.refresh(0, terminal.rows - 1);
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
        onSessionIdRef.current?.(null);
        onAttentionChangeRef.current?.(true);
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
      const theme = terminalThemeForVariant(next, variant);
      terminal.options.theme = theme;
      terminal.options.fontSize = next.fontSize;
      terminal.options.lineHeight = next.lineHeight;
      terminal.options.fontFamily = next.fontFamily;
      terminal.options.cursorBlink = next.cursorBlink;
      terminal.options.scrollback = next.scrollback;
      setBackground(theme.background ?? (variant === 'tab' ? '#000000' : '#0a0b0d'));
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
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const reconnect = () => { setError(''); setStatus('Reconectando…'); setReconnectAttempt((attempt) => attempt + 1); };
  const terminate = () => {
    const activeSessionId = sessionRef.current;
    if (!activeSessionId) return;
    void terminateTerminal(activeSessionId).then(() => { setStatus('Encerrando…'); setSessionId(null); onSessionIdRef.current?.(null); });
  };
  const canRestart = ended && (variant === 'tab' || remoteTerminal);

  return (
    <section
      className={`terminal-panel cx-terminal cx-terminal--${variant}`}
      style={{ ['--terminal-bg' as string]: background }}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      {banner}
      {(error || status === 'Erro') && (
        <div className="cx-terminal-banner" role="alert">
          <span>{error || status}</span>
          {canRestart && (
            <button className="cx-button cx-button--sm ml-auto" type="button" onClick={reconnect}>
              <RotateCcw size={12} aria-hidden /> Reiniciar
            </button>
          )}
        </div>
      )}
      {media.voice.state === 'recording' && (
        <div className="cx-terminal-banner" role="status">
          <span className="flex items-center gap-2"><Mic size={14} className="text-ok animate-pulse" /> Gravando áudio… Pressione o atalho novamente ou clique para parar.</span>
          <button type="button" aria-label="Parar gravação" onClick={media.voice.toggle}><X size={12} aria-hidden /></button>
        </div>
      )}
      {media.message && (
        <div className="cx-terminal-banner" role={media.message.kind === 'error' ? 'alert' : 'status'}>
          <span>{media.message.text}</span>
          <button type="button" aria-label="Dispensar aviso" onClick={media.dismiss}><X size={12} aria-hidden /></button>
        </div>
      )}
      <div className="terminal-frame cx-terminal-frame" ref={containerRef} />
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} label="Ações do terminal" onClose={() => setMenu(null)}>
          {(close) => {
            const act = (fn: () => void) => () => { close(); fn(); };
            return (
              <>
                {isTauriRuntime && Boolean(sessionId) && (
                  <>
                    <MenuItem
                      icon={<Mic size={14} />}
                      onSelect={act(() => {
                        media.voice.toggle();
                      })}
                    >
                      {media.voice.state === 'recording' ? 'Parar gravação de voz' : 'Gravar áudio (Voz)'}
                    </MenuItem>
                    <MenuItem icon={<ImagePlus size={14} />} onSelect={act(media.pick)}>
                      Anexar imagem…
                    </MenuItem>
                    <MenuItem icon={<Camera size={14} />} onSelect={act(media.capture)}>
                      Captura de tela…
                    </MenuItem>
                    <MenuSeparator />
                  </>
                )}
                {Boolean(sessionId) && (
                  <MenuItem icon={<Eraser size={14} />} onSelect={act(() => terminalRef.current?.clear())}>
                    Limpar tela
                  </MenuItem>
                )}
                {canRestart && (
                  <MenuItem icon={<RotateCcw size={14} />} onSelect={act(reconnect)}>
                    Reiniciar terminal
                  </MenuItem>
                )}
                {Boolean(sessionId) && (
                  <MenuItem icon={<Square size={14} />} onSelect={act(terminate)}>
                    Encerrar sessão
                  </MenuItem>
                )}
              </>
            );
          }}
        </ContextMenu>
      )}
    </section>
  );
}
