import { useCallback, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { ArrowLeft, ChevronRight, FileCode2, Folder, FolderOpen, RefreshCw } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';
import { isTauriRuntime, listDirectory, type FileChangeEvent, type FileEntry } from '../lib/runtime';

type FileExplorerProps = { project: Project | null; onOpenFile: (relativePath: string) => void };

export function FileExplorer({ project, onOpenFile }: FileExplorerProps) {
  const [relativePath, setRelativePath] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const loadEntries = useCallback(async () => {
    if (!project) return;
    setLoading(true);
    setError('');
    try {
      setEntries(await listDirectory(project.path, relativePath));
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível ler o diretório.');
    } finally {
      setLoading(false);
    }
  }, [project?.path, relativePath]);

  useEffect(() => {
    setRelativePath('');
  }, [project?.id]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  useEffect(() => {
    if (!isTauriRuntime || !project) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<FileChangeEvent>('file-change', (event) => {
      if (event.payload.projectPath !== project.path) return;
      const changedDirectory = relativePath === '' || event.payload.paths.some((path) => path === relativePath || path.startsWith(`${relativePath}/`));
      if (changedDirectory) void loadEntries();
    }).then((cleanup) => { if (disposed) cleanup(); else unlisten = cleanup; });
    return () => { disposed = true; unlisten?.(); };
  }, [loadEntries, project, relativePath]);

  if (!project) return <div className="empty-panel">Adicione um projeto para explorar arquivos.</div>;

  return <section className="explorer-panel">
    <div className="explorer-toolbar">
      <button className="icon-button" disabled={!relativePath} onClick={() => setRelativePath(parentPath(relativePath))} title="Voltar"><ArrowLeft size={14} /></button>
      <span className="explorer-path">{relativePath || '/'}</span>
      <button className="icon-button" onClick={() => void loadEntries()} title="Atualizar"><RefreshCw size={14} className={loading ? 'spin' : ''} /></button>
    </div>
    {error && <p className="form-error">{error}</p>}
    <div className="file-list">{entries.map((entry) => <button className="file-entry" key={entry.relativePath} onClick={() => entry.kind === 'directory' ? setRelativePath(entry.relativePath) : onOpenFile(entry.relativePath)}>{entry.kind === 'directory' ? <Folder size={14} className="file-icon folder" /> : <FileCode2 size={14} className="file-icon" />}<span>{entry.name}</span>{entry.kind === 'directory' && <ChevronRight size={13} className="file-chevron" />}</button>)}{!loading && entries.length === 0 && !error && <p className="empty-panel">Diretório vazio.</p>}</div>
    {relativePath && <div className="explorer-footer"><FolderOpen size={12} />{project.name}</div>}
  </section>;
}

function parentPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}
