import { useEffect, useMemo, useRef, useState } from 'react';
import Editor, { DiffEditor } from '@monaco-editor/react';
import { Check, RefreshCw, Save, TriangleAlert } from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import type { Project } from '@cactos-ide/shared-types';
import { readStoredPreferences } from '../lib/preferences-storage';
import { isTauriRuntime, readProjectFile, type FileChangeEvent, writeProjectFile } from '../lib/runtime';

type EditorPaneProps = {
  project: Project | null;
  filePath: string | null;
  openFiles: string[];
  diffOriginal: string | null;
  showTabs?: boolean;
  onSelectFile: (filePath: string) => void;
  onCloseFile: (filePath: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onExitDiff: () => void;
};

export function EditorPane({ project, filePath, openFiles, diffOriginal, showTabs = true, onSelectFile, onCloseFile, onDirtyChange, onExitDiff }: EditorPaneProps) {
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [externalContent, setExternalContent] = useState<string | null>(null);
  const contentRef = useRef('');
  const savedContentRef = useRef('');
  const dirty = content !== savedContent;
  const preferences = readEditorPreferences();
  const editorTheme = document.documentElement.dataset.theme === 'daylight' || document.documentElement.dataset.theme === 'paper' ? 'vs' : 'vs-dark';

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!project || !filePath) {
      setContent('');
      setSavedContent('');
      contentRef.current = '';
      savedContentRef.current = '';
      setExternalContent(null);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    void readProjectFile(project.path, filePath).then((file) => {
      setContent(file.content);
      setSavedContent(file.content);
      contentRef.current = file.content;
      savedContentRef.current = file.content;
      setExternalContent(null);
    }).catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'Não foi possível abrir o arquivo.')).finally(() => setLoading(false));
  }, [filePath, project]);

  useEffect(() => {
    if (!isTauriRuntime || !project || !filePath) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<FileChangeEvent>('file-change', (event) => {
      if (event.payload.projectPath !== project.path || !event.payload.paths.includes(filePath)) return;
      void readProjectFile(project.path, filePath).then((file) => {
        if (contentRef.current === savedContentRef.current) {
          setContent(file.content);
          setSavedContent(file.content);
          contentRef.current = file.content;
          savedContentRef.current = file.content;
        } else {
          setExternalContent(file.content);
        }
      }).catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'Não foi possível reler o arquivo alterado.'));
    }).then((cleanup) => { if (disposed) cleanup(); else unlisten = cleanup; });
    return () => { disposed = true; unlisten?.(); };
  }, [filePath, project]);

  const language = useMemo(() => languageFromPath(filePath), [filePath]);
  const save = async () => {
    if (!project || !filePath) return;
    setError('');
    try {
      await writeProjectFile(project.path, filePath, content);
      setSavedContent(content);
      savedContentRef.current = content;
      setExternalContent(null);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível salvar o arquivo.');
    }
  };

  if (!project || !filePath) return <div className="empty-panel"><TriangleAlert size={16} />Selecione um arquivo no Explorer.</div>;

  const reloadExternal = () => {
    if (externalContent === null) return;
    setContent(externalContent);
    setSavedContent(externalContent);
    contentRef.current = externalContent;
    savedContentRef.current = externalContent;
    setExternalContent(null);
    setError('');
  };

  return <section className="editor-panel">
    {showTabs && <div className="editor-tabs">{openFiles.map((openFile) => <button className={`editor-tab ${openFile === filePath ? 'active' : ''}`} key={openFile} onClick={() => onSelectFile(openFile)}><span>{openFile.split('/').pop()}</span><span className="editor-tab-close" onClick={(event) => { event.stopPropagation(); onCloseFile(openFile); }}>×</span></button>)}</div>}
    <header className="editor-toolbar"><span className="editor-file-name">{filePath}{diffOriginal !== null ? ' · Diff HEAD' : ''}</span>{diffOriginal !== null && <button className="secondary-button editor-exit-diff" onClick={onExitDiff}>Editor</button>}<span className="editor-dirty">{dirty ? 'Alterado' : <><Check size={12} />Salvo</>}</span><button className="icon-button" onClick={() => void save()} disabled={!dirty || loading} title="Salvar arquivo"><Save size={14} /></button></header>
    {error && <p className="form-error editor-error">{error}</p>}
    {externalContent !== null && <div className="editor-conflict"><span>O arquivo mudou fora da IDE.</span><button className="secondary-button" onClick={reloadExternal}><RefreshCw size={13} />Recarregar</button><button className="secondary-button" onClick={() => setExternalContent(null)}>Manter edição</button></div>}
    <div className="monaco-frame">
      {diffOriginal !== null ? (
        <DiffEditor
          theme={editorTheme}
          language={language}
          original={diffOriginal}
          modified={content}
          onMount={(diffEditor) => {
            diffEditor.getModifiedEditor().onDidChangeModelContent(() => {
              const next = diffEditor.getModifiedEditor().getValue();
              contentRef.current = next;
              setContent(next);
            });
          }}
          loading="Carregando diff…"
          options={{
            minimap: { enabled: false },
            fontSize: preferences.fontSize,
            fontFamily: preferences.fontFamily,
            fontLigatures: preferences.ligatures,
            lineNumbers: 'on',
            padding: { top: 10 },
            wordWrap: preferences.wordWrap ? 'on' : 'off',
            automaticLayout: true,
            scrollBeyondLastLine: false,
            renderSideBySide: true,
          }}
        />
      ) : (
        <Editor
          theme={editorTheme}
          language={language}
          value={content}
          onChange={(value) => {
            const next = value ?? '';
            contentRef.current = next;
            setContent(next);
          }}
          loading="Carregando arquivo…"
          options={{
            minimap: { enabled: false },
            fontSize: preferences.fontSize,
            fontFamily: preferences.fontFamily,
            tabSize: preferences.tabSize,
            fontLigatures: preferences.ligatures,
            lineNumbers: 'on',
            padding: { top: 10 },
            wordWrap: preferences.wordWrap ? 'on' : 'off',
            automaticLayout: true,
            scrollBeyondLastLine: false,
          }}
        />
      )}
    </div>
  </section>;
}

function readEditorPreferences(): { fontFamily: string; fontSize: number; tabSize: number; wordWrap: boolean; ligatures: boolean } {
  try {
    const preferences = JSON.parse(readStoredPreferences() ?? '{}') as Record<string, unknown>;
    const font = typeof preferences.editorFont === 'string' ? preferences.editorFont : 'Geist Mono';
    return {
      fontFamily: font === 'SF Mono' ? 'SFMono-Regular, Menlo, monospace' : font === 'JetBrains Mono' ? 'JetBrains Mono, monospace' : font === 'Menlo' ? 'Menlo, monospace' : 'Geist Mono, monospace',
      fontSize: typeof preferences.editorFontSize === 'number' ? preferences.editorFontSize : 12,
      tabSize: typeof preferences.tabSize === 'number' ? preferences.tabSize : 2,
      wordWrap: typeof preferences.wordWrap === 'boolean' ? preferences.wordWrap : true,
      ligatures: typeof preferences.ligatures === 'boolean' ? preferences.ligatures : true,
    };
  } catch {
    return { fontFamily: 'Geist Mono, monospace', fontSize: 12, tabSize: 2, wordWrap: true, ligatures: true };
  }
}

function languageFromPath(filePath: string | null): string {
  const extension = filePath?.split('.').pop()?.toLowerCase();
  const languages: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', json: 'json', html: 'html', css: 'css', md: 'markdown', py: 'python', rs: 'rust', sql: 'sql', yaml: 'yaml', yml: 'yaml' };
  return languages[extension ?? ''] ?? 'plaintext';
}
