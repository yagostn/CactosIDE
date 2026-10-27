import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, ChevronRight, Folder, Home, Loader2, Search } from 'lucide-react';
import { listSshDirectories, runtimeErrorMessage } from '../../lib/runtime';
import { Button } from '../ui/Button';

type RemoteFolderBrowserProps = {
  connectionId: string;
  initialPath: string;
  onBack: () => void;
  onSelect: (path: string) => void;
};

function parentPath(path: string) {
  return path === '/' ? '/' : path.slice(0, path.lastIndexOf('/')) || '/';
}

function childPath(path: string, name: string) {
  return `${path === '/' ? '' : path}/${name}`;
}

export function RemoteFolderBrowser({ connectionId, initialPath, onBack, onSelect }: RemoteFolderBrowserProps) {
  const [path, setPath] = useState('');
  const [directories, setDirectories] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const navigate = useCallback(async (target: string) => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const listing = await listSshDirectories(connectionId, target);
      if (currentRequest !== requestId.current) return;
      setPath(listing.path);
      setDirectories(listing.directories);
      setQuery('');
    } catch (caught) {
      if (currentRequest !== requestId.current) return;
      setError(runtimeErrorMessage(caught, 'Não foi possível listar as pastas deste host.'));
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [connectionId]);

  useEffect(() => {
    void navigate(initialPath.startsWith('/') ? initialPath : '');
    return () => { requestId.current += 1; };
  }, [initialPath, navigate]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const target = query.trim();
    if (target.startsWith('/')) void navigate(target);
  };

  const segments = path.split('/').filter(Boolean);
  const filtered = directories.filter((name) => name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  return (
    <div className="cx-remote-browser">
      <p className="cx-hint">Navegue pelas pastas do host SSH. Apenas diretórios são listados; nenhuma pasta é copiada para a IDE.</p>
      <nav className="cx-remote-breadcrumb" aria-label="Caminho remoto">
        <Button size="sm" variant="ghost" aria-label="Pasta acima" disabled={!path || path === '/' || loading} icon={<ArrowUp size={16} />} onClick={() => void navigate(parentPath(path))} />
        <Button size="sm" variant="ghost" aria-label="Raiz do host" disabled={loading} icon={<Home size={16} />} onClick={() => void navigate('/')} />
        <button type="button" onClick={() => void navigate('/')} disabled={loading}>/</button>
        {segments.map((segment, index) => (
          <span key={`${index}-${segment}`} className="cx-remote-crumb">
            <ChevronRight size={13} aria-hidden />
            <button type="button" disabled={loading} onClick={() => void navigate(`/${segments.slice(0, index + 1).join('/')}`)}>{segment}</button>
          </span>
        ))}
      </nav>
      <form className="cx-remote-search" onSubmit={submitSearch}>
        <Search size={16} aria-hidden />
        <input aria-label="Filtrar pastas ou informar caminho absoluto" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filtrar pastas ou digitar um caminho absoluto…" spellCheck={false} />
        {query.trim().startsWith('/') && <Button type="submit" size="sm" disabled={loading}>Ir</Button>}
      </form>
      <div className="cx-remote-list" aria-label="Pastas remotas" aria-busy={loading}>
        {loading ? <div className="cx-remote-message"><Loader2 size={17} className="cx-spin" aria-hidden /> Buscando pastas no host…</div> :
          error ? <div className="cx-remote-message cx-remote-message--error" role="alert">{error}<Button size="sm" onClick={() => void navigate(path || '')}>Tentar novamente</Button></div> :
          filtered.length === 0 ? <div className="cx-remote-message">{directories.length ? 'Nenhuma pasta corresponde ao filtro.' : 'Esta pasta não contém subpastas.'}</div> :
          filtered.map((name) => (
            <button type="button" className="cx-remote-folder" key={name} onClick={() => void navigate(childPath(path, name))}>
              <Folder size={17} aria-hidden /><span>{name}</span><ChevronRight size={15} aria-hidden />
            </button>
          ))}
      </div>
      <div className="cx-remote-browser-footer">
        <span className="cx-hint">{path ? `Abrir como projeto neste host · ${path}` : 'Selecione uma pasta no host.'}</span>
        <div className="cx-modal-footer">
          <Button onClick={onBack}>Voltar</Button>
          <Button variant="primary" disabled={!path || loading || !!error} onClick={() => onSelect(path)}>Selecionar pasta</Button>
        </div>
      </div>
    </div>
  );
}
