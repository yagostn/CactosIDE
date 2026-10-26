import { useCallback, useEffect, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { listen } from '@tauri-apps/api/event';
import { ArrowLeft, ArrowRight, ExternalLink, Globe2, RotateCw } from 'lucide-react';
import { openAppLink } from '../../../lib/app-links';
import { isTauriRuntime, runtimeErrorMessage } from '../../../lib/runtime';
import { IconButton } from '../../shared/IconButton';
import { Button } from '../../ui/Button';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { parseComments } from '../NodeComments';
import { browserProbe, browserWindowAction, browserWindowExists, closeBrowserWindow, openBrowserWindow, type BrowserProbe } from '../canvas-backend';
import { STORAGE_PROFILES, validateBrowserUrl, type StorageProfile } from '../browser-url';

const asProfile = (value: unknown): StorageProfile => (value === 'workspace' || value === 'global' ? value : 'isolated');

/**
 * Navegador do painel. A navegação real acontece numa janela de WebView do sistema com perfil de
 * armazenamento próprio. A prévia dentro do painel (iframe) só existe quando o perfil é "global" e o
 * site permite ser incorporado; nunca fingimos compatibilidade.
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

  useEffect(() => setAddress(url), [url]);

  useEffect(() => {
    if (!url || !isTauriRuntime) return setProbe(null);
    let cancelled = false;
    setProbing(true);
    setError(null);
    void browserProbe(url)
      .then((result) => !cancelled && setProbe(result))
      .catch((caught) => { if (!cancelled) { setProbe(null); setError(runtimeErrorMessage(caught, 'Não foi possível consultar o site.')); } })
      .finally(() => !cancelled && setProbing(false));
    return () => { cancelled = true; };
  }, [url]);

  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void browserWindowExists(id).then((open) => !disposed && setWindowOpen(open)).catch(() => undefined);
    void listen<string>('browser-window-closed', (event) => { if (event.payload.endsWith(id.replace(/[^a-zA-Z0-9-]/g, ''))) setWindowOpen(false); }).then((cleanup) => (disposed ? cleanup() : (unlisten = cleanup)));
    return () => { disposed = true; unlisten?.(); };
  }, [id]);

  const openWindow = useCallback(async () => {
    setError(null);
    try {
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
    if (windowOpen) await browserWindowAction(id, 'navigate', check.url).catch((caught) => setError(runtimeErrorMessage(caught, 'Falha ao navegar.')));
  };
  const nav = (action: 'back' | 'forward' | 'reload') => {
    if (windowOpen) void browserWindowAction(id, action).catch((caught) => setError(runtimeErrorMessage(caught, 'Falha ao navegar.')));
    else if (action === 'reload') setReloadKey((key) => key + 1);
  };

  const canPreview = Boolean(url) && profile === 'global' && probe?.embeddable === true && !windowOpen;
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
          <IconButton label="Voltar" size="sm" type="button" disabled={!windowOpen} onClick={() => nav('back')}><ArrowLeft size={14} aria-hidden /></IconButton>
          <IconButton label="Avançar" size="sm" type="button" disabled={!windowOpen} onClick={() => nav('forward')}><ArrowRight size={14} aria-hidden /></IconButton>
          <IconButton label="Recarregar" size="sm" type="button" disabled={!url} onClick={() => nav('reload')}><RotateCw size={14} aria-hidden /></IconButton>
          <input aria-label="Endereço" value={address} placeholder="https://…" onChange={(event) => setAddress(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
          <IconButton label="Abrir no navegador do sistema" size="sm" type="button" disabled={!url} onClick={() => void openAppLink(url)}><ExternalLink size={14} aria-hidden /></IconButton>
        </form>
        {canPreview ? (
          <iframe key={reloadKey} title={`Prévia de ${title}`} src={url} sandbox="allow-scripts allow-forms allow-popups allow-same-origin" referrerPolicy="no-referrer" />
        ) : (
          <div className="cv-browser-card">
            <Globe2 size={30} aria-hidden />
            <strong>{windowOpen ? 'Navegador aberto em uma janela própria' : url ? 'Abra o site em uma janela do app' : 'Informe um endereço'}</strong>
            <p>
              Perfil de armazenamento: <b>{profileLabel}</b>.{' '}
              {profile !== 'global' && 'A prévia dentro do painel só está disponível no perfil global; por isso o site abre em uma janela do WebView real, com cookies separados.'}
              {profile === 'global' && probe && !probe.embeddable && (probe.reason ?? 'O site não permite ser incorporado.')}
            </p>
            {url && (
              <div className="cv-pty-actions">
                <Button variant="primary" size="sm" onClick={() => void openWindow()}>{windowOpen ? 'Focar janela' : 'Abrir janela do navegador'}</Button>
                {windowOpen && <Button size="sm" onClick={() => void closeBrowserWindow(id).then(() => setWindowOpen(false))}>Fechar janela</Button>}
              </div>
            )}
          </div>
        )}
        {error && <p role="alert" className="cv-pty-error">{error}</p>}
      </div>
    </CanvasNodeFrame>
  );
}
