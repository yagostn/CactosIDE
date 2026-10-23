import { useState } from 'react';
import { ExternalLink, Globe, LayoutGrid, RefreshCw, ArrowLeft, ArrowRight } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';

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
    <section className="browser-panel" style={{ display: 'flex', flexDirection: 'column', height: '100%', background: '#1c1c1c' }}>
      <header className="browser-toolbar" style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px 10px', background: '#202020', borderBottom: '1px solid #363636' }}>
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

          <div style={{ flex: 1, display: 'flex', alignItems: 'center', background: '#272727', border: '1px solid #3e3e3e', borderRadius: '4px', padding: '0 8px' }}>
            <Globe size={13} style={{ color: '#888', marginRight: '6px' }} />
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://localhost:5173"
              style={{ flex: 1, background: 'transparent', border: 0, outline: 'none', color: '#eee', fontSize: '11px', height: '26px' }}
            />
          </div>

          <button type="submit" className="primary-button" style={{ height: '26px', padding: '0 8px', fontSize: '10px' }}>
            Ir
          </button>
          <button type="button" className="icon-button" onClick={handleOpenExternal} style={{ width: '25px', height: '25px' }} title="Abrir no navegador do sistema">
            <ExternalLink size={13} />
          </button>
          <button type="button" className="secondary-button" onClick={addBrowserToCanvas} style={{ height: '26px', padding: '0 6px', fontSize: '9px' }} title="Adicionar ao canvas">
            <LayoutGrid size={12} />
          </button>
        </form>

        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
          <span style={{ fontSize: '9px', color: '#777' }}>{project ? project.name : 'Local'} '·' Portas:</span>
          {commonPorts.map((port) => (
            <button
              key={port}
              type="button"
              onClick={() => handlePortClick(port)}
              style={{
                fontSize: '9px',
                padding: '1px 6px',
                borderRadius: '3px',
                background: currentUrl.includes(`:${port}`) ? '#2563eb' : '#2b2b2b',
                color: currentUrl.includes(`:${port}`) ? '#fff' : '#aaa',
                border: '1px solid #3d3d3d',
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
          title="Workflow IDE Local Preview"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          style={{ width: '100%', height: '100%', border: 0, background: '#fff' }}
        />
      </div>
    </section>
  );
}
