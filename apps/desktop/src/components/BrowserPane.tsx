import { useState } from 'react';
import { ExternalLink, Globe, RefreshCw, ArrowLeft, ArrowRight } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { CanvasIcon } from './shared/CanvasIcon';

type BrowserPaneProps = {
  project: Project | null;
  onAddNodeToCanvas?: (kind: 'browser', title: string, description: string, meta: string) => void;
};

export function BrowserPane({ project, onAddNodeToCanvas }: BrowserPaneProps) {
  const [url, setUrl] = useState('http://localhost:5173');
  const [currentUrl, setCurrentUrl] = useState('http://localhost:5173');
  const [key, setKey] = useState(1);

  const commonPorts = [5173, 3000, 8080, 4173, 8000];

  const handleNavigate = (event: React.FormEvent) => {
    event.preventDefault();
    let target = url.trim();
    if (!target.startsWith('http://') && !target.startsWith('https://')) {
      target = `http://${target}`;
    }
    setUrl(target);
    setCurrentUrl(target);
    setKey((prev) => prev + 1);
  };

  const handlePortClick = (port: number) => {
    const target = `http://localhost:${port}`;
    setUrl(target);
    setCurrentUrl(target);
    setKey((prev) => prev + 1);
  };

  const handleReload = () => {
    setKey((prev) => prev + 1);
  };

  const handleOpenExternal = () => {
    window.open(currentUrl, '_blank');
  };

  const addBrowserToCanvas = () => {
    onAddNodeToCanvas?.('browser', 'Visualizador Web', `URL: ${currentUrl}`, 'Browser local');
  };

  return (
    <section className="browser-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%', background: 'var(--background)' }}>
      <header className="browser-toolbar" style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px 10px', background: 'var(--sidebar)', borderBottom: '1px solid var(--border)' }}>
        <form onSubmit={handleNavigate} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button type="button" className="icon-button" style={{ width: '25px', height: '25px' }} title="Voltar" disabled>
            <ArrowLeft size={13} />
          </button>
          <button type="button" className="icon-button" style={{ width: '25px', height: '25px' }} title="Avançar" disabled>
            <ArrowRight size={13} />
          </button>
          <button type="button" className="icon-button" onClick={handleReload} style={{ width: '25px', height: '25px' }} title="Recarregar">
            <RefreshCw size={13} />
          </button>

          <div style={{ flex: 1, display: 'flex', alignItems: 'center', background: 'var(--background)', border: '1px solid var(--border)', borderRadius: '4px', padding: '0 8px' }}>
            <Globe size={13} style={{ color: 'var(--muted-foreground)', marginRight: '6px' }} />
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://localhost:5173"
              style={{ flex: 1, background: 'transparent', border: 0, outline: 'none', color: 'var(--foreground)', fontSize: '11px', height: '26px' }}
            />
          </div>

          <button type="submit" className="primary-button" style={{ height: '26px', padding: '0 8px', fontSize: '10px' }}>
            Ir
          </button>
          <button type="button" className="icon-button" onClick={handleOpenExternal} style={{ width: '25px', height: '25px' }} title="Abrir no navegador do sistema">
            <ExternalLink size={13} />
          </button>
          <button type="button" className="secondary-button" onClick={addBrowserToCanvas} style={{ height: '26px', padding: '0 6px', fontSize: '9px' }} title="Adicionar ao canvas">
            <CanvasIcon size={12} />
          </button>
        </form>

        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
          <span style={{ fontSize: '9px', color: 'var(--muted-foreground)' }}>{project ? project.name : 'Local'} · Portas:</span>
          {commonPorts.map((port) => (
            <button
              key={port}
              type="button"
              onClick={() => handlePortClick(port)}
              style={{
                fontSize: '9px',
                padding: '1px 6px',
                borderRadius: '3px',
                background: currentUrl.includes(`:${port}`) ? 'var(--primary)' : 'var(--surface)',
                color: currentUrl.includes(`:${port}`) ? 'var(--primary-foreground)' : 'var(--muted-foreground)',
                border: '1px solid var(--border)',
                cursor: 'pointer',
              }}
            >
              :{port}
            </button>
          ))}
        </div>
      </header>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', position: 'relative' }}>
        <iframe
          key={key}
          src={currentUrl}
          title="Cactos IDE Local Preview"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          style={{ width: '100%', height: '100%', border: 0, background: '#fff' }}
        />
      </div>
    </section>
  );
}
