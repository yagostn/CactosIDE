import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore, type NodeProps } from '@xyflow/react';
import { listen } from '@tauri-apps/api/event';
import { ArrowLeft, ArrowRight, ExternalLink, Globe2, RotateCw, Smartphone } from 'lucide-react';
import { openAppLink } from '../../../lib/app-links';
import { isTauriRuntime, runtimeErrorMessage } from '../../../lib/runtime';
import { IconButton } from '../../shared/IconButton';
import { Button } from '../../ui/Button';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { parseComments } from '../NodeComments';
import { browserEmbedSync, browserProbe, browserWindowAction, browserWindowExists, closeBrowserWindow, openBrowserWindow, type BrowserProbe } from '../canvas-backend';
import { STORAGE_PROFILES, validateBrowserUrl, type StorageProfile } from '../browser-url';
import { DEVICE_GROUPS, DEVICE_PRESETS, FRAME_INSETS, deviceSize, findDevice, fitScale } from '../browser-devices';

/** Troca a saída crua do curl por uma frase clara. */
function friendlyUnreachable(raw: string, url: string): string {
  let host = url;
  try { host = new URL(url).host; } catch { /* mantém a URL */ }
  if (/Failed to connect|Couldn't connect|Connection refused/i.test(raw)) return `Nada está respondendo em ${host}.`;
  if (/resolve host/i.test(raw)) return `Não foi possível encontrar o endereço ${host}.`;
  if (/timed out|timeout/i.test(raw)) return `${host} demorou demais para responder.`;
  const clean = raw.replace(/^permissão negada:\s*/i, '').trim();
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
}

const asProfile = (value: unknown): StorageProfile => (value === 'workspace' || value === 'global' ? value : 'isolated');

/**
 * Navegador do painel: um WebView real (do sistema) posicionado sobre a área do painel, com perfil de
 * armazenamento próprio e sem acesso ao IPC do app. Segue pan/zoom do canvas e some quando um diálogo/menu
 * está aberto ou o painel sai da área visível. Também pode abrir em janela separada.
 */
export function BrowserNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  const url = typeof data.url === 'string' ? data.url : '';
  const profile = asProfile(data.profile);
  const title = String(data.title ?? (typeof data.name === 'string' && data.name ? data.name : 'Navegador'));
  const [address, setAddress] = useState(url);
  const [probe, setProbe] = useState<BrowserProbe | null>(null);
  const [probing, setProbing] = useState(false);
  const [windowOpen, setWindowOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const zoom = useStore((state) => state.transform[2]);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const workspaceId = actions.workspace?.id ?? '';
  const device = findDevice(data.device);
  const landscape = data.landscape === true;
  const stageRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ width: 0, height: 0 });
  const fixed = device.id !== 'fit';
  const scale = fixed ? fitScale(device, landscape, avail.width, avail.height) : 1;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const designWidthRef = useRef(0);

  useEffect(() => setAddress(url), [url]);

  useEffect(() => {
    if (!url || !isTauriRuntime) return setProbe(null);
    let cancelled = false;
    setProbing(true);
    setError(null);
    void browserProbe(url)
      .then((result) => { if (!cancelled) { setProbe(result); setUnreachable(null); } })
      .catch((caught) => { if (!cancelled) { setProbe(null); setUnreachable(friendlyUnreachable(runtimeErrorMessage(caught, 'Não foi possível consultar o site.'), url)); } })
      .finally(() => !cancelled && setProbing(false));
    return () => { cancelled = true; };
  }, [url, reloadKey]);

  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void browserWindowExists(id).then((open) => !disposed && setWindowOpen(open)).catch(() => undefined);
    void listen<string>('browser-window-closed', (event) => { if (event.payload.endsWith(id.replace(/[^a-zA-Z0-9-]/g, ''))) setWindowOpen(false); }).then((cleanup) => (disposed ? cleanup() : (unlisten = cleanup)));
    return () => { disposed = true; unlisten?.(); };
  }, [id]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return;
    const measure = () => setAvail({ width: stage.clientWidth - 16, height: stage.clientHeight - 16 });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  });

  useEffect(() => {
    if (!unreachable) return;
    const timer = window.setInterval(() => setReloadKey((key) => key + 1), 4000);
    return () => window.clearInterval(timer);
  }, [unreachable]);

  const embedActive = isTauriRuntime && Boolean(url) && !windowOpen && !unreachable;
  useEffect(() => {
    const element = viewRef.current;
    if (!embedActive || !element) return;
    let frame = 0;
    let last = '';
    let stopped = false;
    const push = (visible: boolean, rect: { x: number; y: number; width: number; height: number }, measuredWidth: number) => {
      // Com aparelho escolhido, o zoom é largura na tela ÷ largura do aparelho: a página vê exatamente o viewport do aparelho.
      const effectiveZoom = designWidthRef.current > 0 ? Math.round((measuredWidth / designWidthRef.current) * 10000) / 10000 : zoomRef.current;
      const key = `${visible}|${rect.x}|${rect.y}|${rect.width}|${rect.height}|${effectiveZoom}`;
      if (key === last) return;
      last = key;
      void browserEmbedSync({ nodeId: id, workspaceId, url, profile, bounds: { ...rect, zoom: effectiveZoom, visible } }).catch((caught) => setError(runtimeErrorMessage(caught, 'Não foi possível abrir o navegador no painel.')));
    };
    const tick = () => {
      if (stopped) return;
      const box = element.getBoundingClientRect();
      const pane = element.closest('.react-flow')?.getBoundingClientRect();
      const left = Math.max(box.left, pane?.left ?? 0);
      const top = Math.max(box.top, pane?.top ?? 0);
      const right = Math.min(box.right, pane?.right ?? window.innerWidth);
      const bottom = Math.min(box.bottom, pane?.bottom ?? window.innerHeight);
      const overlay = Boolean(document.querySelector('[role="dialog"], [role="menu"], [aria-modal="true"]'));
      const rect = { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
      push(!overlay && !document.hidden && rect.width >= 40 && rect.height >= 40, rect, box.width);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      void browserEmbedSync({ nodeId: id, workspaceId, url, profile, bounds: { x: 0, y: 0, width: 0, height: 0, zoom: 1, visible: false } }).catch(() => undefined);
    };
  }, [embedActive, id, workspaceId, url, profile]);

  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<{ label: string; url: string }>('browser-navigated', (event) => {
      if (event.payload.label.endsWith(id.replace(/[^a-zA-Z0-9-]/g, ''))) setAddress(event.payload.url);
    }).then((cleanup) => (disposed ? cleanup() : (unlisten = cleanup)));
    return () => { disposed = true; unlisten?.(); };
  }, [id]);

  const openWindow = useCallback(async () => {
    setError(null);
    try {
      await closeBrowserWindow(id).catch(() => undefined);
      await openBrowserWindow({ nodeId: id, workspaceId: actions.workspace?.id ?? '', title, url, profile });
      setWindowOpen(true);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível abrir a janela do navegador.'));
    }
  }, [actions.workspace?.id, id, profile, title, url]);

  const go = async () => {
    const check = validateBrowserUrl(address);
    if (!check.ok) return setError(check.error);
    setError(null);
    actions.updateNode(id, { data: { url: check.url } });
    if (embedActive || windowOpen) await browserWindowAction(id, 'navigate', check.url).catch((caught) => setError(runtimeErrorMessage(caught, 'Falha ao navegar.')));
  };
  const nav = (action: 'back' | 'forward' | 'reload') => {
    if (unreachable && action === 'reload') setReloadKey((key) => key + 1);
    else if (embedActive || windowOpen) void browserWindowAction(id, action).catch((caught) => setError(runtimeErrorMessage(caught, 'Falha ao navegar.')));
    else if (action === 'reload') setReloadKey((key) => key + 1);
  };

  const dims = deviceSize(device, landscape);
  designWidthRef.current = fixed ? dims.width : 0;
  const inset = FRAME_INSETS[device.frame];
  const canPreview = !isTauriRuntime && Boolean(url) && profile === 'global' && probe?.embeddable === true;
  const profileLabel = STORAGE_PROFILES.find((option) => option.id === profile)?.label ?? '';

  return (
    <CanvasNodeFrame
      id={id}
      kind="browser"
      title={title}
      selected={Boolean(selected)}
      icon={<Globe2 size={14} />}
      comments={parseComments(data.comments)}
      status={windowOpen ? 'janela aberta' : probing ? 'verificando…' : undefined}
      onOpen={url ? { label: 'Abrir no navegador do sistema', run: () => void openAppLink(url) } : undefined}
    >
      <div className="cv-browser">
        <form className="cv-browser-bar" onSubmit={(event) => { event.preventDefault(); void go(); }}>
          <IconButton label="Voltar" size="sm" type="button" disabled={!embedActive && !windowOpen} onClick={() => nav('back')}><ArrowLeft size={14} aria-hidden /></IconButton>
          <IconButton label="Avançar" size="sm" type="button" disabled={!embedActive && !windowOpen} onClick={() => nav('forward')}><ArrowRight size={14} aria-hidden /></IconButton>
          <IconButton label="Recarregar" size="sm" type="button" disabled={!url} onClick={() => nav('reload')}><RotateCw size={14} aria-hidden /></IconButton>
          <select className="cv-browser-device" aria-label="Tipo de tela" value={device.id} onChange={(event) => actions.updateNode(id, { data: { device: event.target.value } })} onKeyDown={(event) => event.stopPropagation()}>
            {DEVICE_GROUPS.map((group) => (
              <optgroup key={group} label={group}>
                {DEVICE_PRESETS.filter((preset) => preset.group === group).map((preset) => <option key={preset.id} value={preset.id}>{preset.id === 'fit' ? preset.label : `${preset.label} · ${preset.width}×${preset.height}`}</option>)}
              </optgroup>
            ))}
          </select>
          {(device.frame === 'phone' || device.frame === 'tablet') && <IconButton label={landscape ? 'Modo retrato' : 'Modo paisagem'} size="sm" type="button" onClick={() => actions.updateNode(id, { data: { landscape: !landscape } })}><Smartphone size={14} aria-hidden style={landscape ? { transform: 'rotate(90deg)' } : undefined} /></IconButton>}
          <input aria-label="Endereço" value={address} placeholder="https://…" onChange={(event) => setAddress(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
          <IconButton label="Abrir no navegador do sistema" size="sm" type="button" disabled={!url} onClick={() => void openAppLink(url)}><ExternalLink size={14} aria-hidden /></IconButton>
        </form>
        {embedActive ? (
          <div className="cv-browser-stage" ref={stageRef}>
            {fixed ? (
              <div className={`cv-device cv-device-${device.frame}`} data-android={device.android || undefined} style={{ padding: `${inset.top * scale}px ${inset.right * scale}px ${inset.bottom * scale}px ${inset.left * scale}px` }}>
                <div className="cv-browser-view" ref={viewRef} data-testid="browser-embed" style={{ flex: 'none', width: dims.width * scale, height: dims.height * scale }}>
                  <div className="cv-browser-loading"><Globe2 size={22} aria-hidden /><span>Carregando…</span></div>
                </div>
              </div>
            ) : (
              <div className="cv-browser-view" ref={viewRef} data-testid="browser-embed">
                <div className="cv-browser-loading"><Globe2 size={22} aria-hidden /><span>Carregando…</span></div>
              </div>
            )}
          </div>
        ) : canPreview ? (
          <iframe key={reloadKey} title={`Prévia de ${title}`} src={url} sandbox="allow-scripts allow-forms allow-popups allow-same-origin" referrerPolicy="no-referrer" />
        ) : (
          <div className="cv-browser-card">
            <Globe2 size={30} aria-hidden />
            <strong>{unreachable ? 'Não foi possível abrir este endereço' : windowOpen ? 'Navegador aberto em uma janela própria' : url ? 'Abra o site em uma janela do app' : 'Informe um endereço'}</strong>
            <p>
              {unreachable ? `${unreachable} Se for um servidor local, inicie-o: o painel tenta de novo sozinho a cada poucos segundos.` : <>Perfil de armazenamento: <b>{profileLabel}</b>.</>}{' '}

              {profile === 'global' && probe && !probe.embeddable && (probe.reason ?? 'O site não permite ser incorporado.')}
            </p>
            {unreachable && <Button variant="primary" size="sm" onClick={() => setReloadKey((key) => key + 1)}>Tentar novamente</Button>}
            {url && !unreachable && (
              <div className="cv-pty-actions">
                <Button variant="primary" size="sm" onClick={() => void openWindow()}>{windowOpen ? 'Focar janela' : 'Abrir em janela separada'}</Button>
                {windowOpen && <Button size="sm" onClick={() => void closeBrowserWindow(id).then(() => setWindowOpen(false))}>Fechar janela</Button>}
              </div>
            )}
          </div>
        )}
        {embedActive && <div className="cv-browser-foot"><Button size="sm" onClick={() => void openWindow()}>Abrir em janela separada</Button></div>}
        {error && <p role="alert" className="cv-pty-error">{error}</p>}
      </div>
    </CanvasNodeFrame>
  );
}
