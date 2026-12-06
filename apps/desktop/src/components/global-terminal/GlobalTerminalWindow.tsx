import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { homeDir } from '@tauri-apps/api/path';
import { Minus, RotateCcw, X } from 'lucide-react';
import type { Project, SshConnection } from '@cactos-ide/shared-types';
import { desktopOs } from '../../lib/platform';
import { isTauriRuntime, listSshConnections, terminateTerminal } from '../../lib/runtime';
import { readStoredPreferences } from '../../lib/preferences-storage';
import { clampRect, useGlobalTerminal, WINDOW_LIMITS, type WindowRect } from '../../stores/global-terminal-store';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { IconButton } from '../shared/IconButton';
import { TerminalView } from '../terminal/TerminalView';

const GLOBAL_WORKSPACE = '__global__';
const LOCAL_LABEL = { macos: 'Local Mac', windows: 'Local Windows', linux: 'Local Linux', unknown: 'Local' }[desktopOs];

/** Pasta inicial configurada nas preferências (ou a pasta do usuário). Nunca a pasta de um projeto. */
export function configuredGlobalCwd(): string | null {
  try {
    const value = (JSON.parse(readStoredPreferences() ?? '{}') as { globalTerminalCwd?: unknown }).globalTerminalCwd;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Terminal global: PTY real do backend existente, sem vínculo com projeto/worktree. Painel flutuante
 * que se move, redimensiona, minimiza e só encerra a sessão com confirmação.
 */
export function GlobalTerminalWindow() {
  const { open, minimized, rect, host, generation, live, setRect, setMinimized, closeWindow, setHost, setLive, restart } = useGlobalTerminal();
  const [cwd, setCwd] = useState<string | null>(null);
  const [connections, setConnections] = useState<SshConnection[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState({ rows: 0, cols: 0 });
  const [confirm, setConfirm] = useState<null | { title: string; description: string; label: string; run: () => void }>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);
  const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

  const current = useMemo<WindowRect>(
    () => clampRect(rect ?? { width: WINDOW_LIMITS.defaultWidth, height: WINDOW_LIMITS.defaultHeight, x: window.innerWidth - WINDOW_LIMITS.defaultWidth - 72, y: window.innerHeight - WINDOW_LIMITS.defaultHeight - 56 }, viewport()),
     
    [rect, open],
  );
  const [geometry, setGeometry] = useState(current);
  useEffect(() => setGeometry(current), [current]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      const preferred = configuredGlobalCwd();
      const home = (isTauriRuntime ? await homeDir().catch(() => '/') : '/') || '/';
      if (!cancelled) setCwd(preferred ?? home.replace(/(.)\/$/, '$1'));
    })();
    void listSshConnections().then((list) => !cancelled && setConnections(list)).catch(() => undefined);
    return () => { cancelled = true; };
  }, [open, generation]);

  useEffect(() => {
    const onResize = () => setGeometry((value) => clampRect(value, viewport()));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Persistir o tamanho após o usuário redimensionar pelo canto (resize nativo do CSS).
  useEffect(() => {
    const node = frameRef.current;
    if (!node || !open || minimized) return;
    const observer = new ResizeObserver(() => {
      const box = node.getBoundingClientRect();
      if (Math.abs(box.width - geometry.width) > 2 || Math.abs(box.height - geometry.height) > 2) {
        const next = clampRect({ x: box.left, y: box.top, width: box.width, height: box.height }, viewport());
        setGeometry(next);
        setRect(next);
        // A janela usa resize nativo do CSS. Avise o xterm depois de cada
        // alteração para recalcular colunas/linhas e enviar o novo tamanho ao PTY.
        window.dispatchEvent(new Event('cactos-ide:layout-changed'));
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [open, minimized, geometry.width, geometry.height, setRect]);

  // Projeto sintético apenas para reaproveitar a camada PTY; o diretório é o inicial do terminal global.
  const globalProject = useMemo<Project | null>(
    () => (cwd && host === 'local' ? { id: GLOBAL_WORKSPACE, name: 'Global', path: cwd, createdAt: '', updatedAt: '' } : null),
    [cwd, host],
  );

  const hostLabel = host === 'local' ? LOCAL_LABEL : `SSH: ${connections.find((connection) => connection.id === host)?.name ?? 'host'}`;

  const endSession = async () => {
    if (sessionId) await terminateTerminal(sessionId).catch(() => undefined);
    setSessionId(null);
    setLive(false);
  };
  const askBeforeLosingSession = (title: string, description: string, label: string, run: () => void) => {
    if (live) setConfirm({ title, description, label, run });
    else run();
  };

  const onDragStart = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button, select')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startY: event.clientY, x: geometry.x, y: geometry.y };
  };
  const onDragMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    setGeometry((value) => clampRect({ ...value, x: state.x + event.clientX - state.startX, y: state.y + event.clientY - state.startY }, viewport()));
  };
  const onDragEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setRect(geometry);
  };

  if (!open) return null;
  return (
    <>
      <div
        ref={frameRef}
        className="cx-gt-window"
        role="dialog"
        aria-label="Terminal global"
        hidden={minimized}
        style={{ left: geometry.x, top: geometry.y, width: geometry.width, height: geometry.height, minWidth: WINDOW_LIMITS.minWidth, minHeight: WINDOW_LIMITS.minHeight }}
      >
        <div className="cx-gt-header" onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={() => { drag.current = null; }}>
          <span className="cx-gt-title" title="Não vinculado a nenhum projeto">Global · {hostLabel}{dimensions.cols > 0 && <small className="cx-gt-dimensions">{dimensions.cols}×{dimensions.rows}</small>}</span>
          <select
            className="cx-select cx-select--inline cx-select--tiny"
            aria-label="Host do terminal global"
            value={host}
            onChange={(event) => {
              const next = event.target.value;
              askBeforeLosingSession('Trocar de host?', 'A sessão atual será encerrada e uma nova será aberta no host escolhido.', 'Trocar e encerrar', () => { void endSession(); setHost(next); });
            }}
          >
            <option value="local">{LOCAL_LABEL}</option>
            {connections.map((connection) => <option key={connection.id} value={connection.id}>SSH: {connection.name}</option>)}
          </select>
          <span className="cx-spacer" />
          <IconButton label="Nova sessão" size="sm" onClick={() => askBeforeLosingSession('Reiniciar a sessão?', 'A sessão atual e qualquer comando em execução nela serão encerrados.', 'Reiniciar', () => { void endSession(); restart(); })}><RotateCcw size={13} aria-hidden /></IconButton>
          <IconButton label="Minimizar (a sessão continua)" size="sm" onClick={() => setMinimized(true)}><Minus size={14} aria-hidden /></IconButton>
          <IconButton label="Fechar terminal global" size="sm" onClick={() => askBeforeLosingSession('Fechar o terminal global?', 'A sessão está ativa. Fechar encerra o shell e qualquer comando em execução. Para manter a sessão, use Minimizar.', 'Encerrar e fechar', () => { void endSession(); closeWindow(); })}><X size={14} aria-hidden /></IconButton>
        </div>
        <div className="cx-gt-body">
          {host === 'local' ? (
            globalProject ? <TerminalView key={`local-${generation}`} variant="tab" project={globalProject} workspaceId={GLOBAL_WORKSPACE} reuseRunning={false} onDimensionsChange={(rows, cols) => setDimensions({ rows, cols })} onSessionId={(id) => { setSessionId(id); setLive(id !== null); }} /> : <p className="cx-hint cx-pad">Preparando o terminal…</p>
          ) : (
            <TerminalView key={`ssh-${host}-${generation}`} variant="tab" project={null} sshConnectionId={host} workspaceId={GLOBAL_WORKSPACE} reuseRunning={false} onDimensionsChange={(rows, cols) => setDimensions({ rows, cols })} onSessionId={(id) => { setSessionId(id); setLive(id !== null); }} />
          )}
        </div>
      </div>
      <ConfirmDialog
        open={confirm !== null}
        destructive
        title={confirm?.title ?? ''}
        description={confirm?.description ?? ''}
        confirmLabel={confirm?.label}
        onCancel={() => setConfirm(null)}
        onConfirm={() => { const action = confirm; setConfirm(null); action?.run(); }}
      />
    </>
  );
}
