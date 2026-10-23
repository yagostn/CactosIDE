import { useEffect, useMemo, useState } from 'react';
import Editor from '@monaco-editor/react';
import { Check, Save, TriangleAlert } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';
import { readProjectFile, writeProjectFile } from '../lib/runtime';

type EditorPaneProps = { project: Project | null; filePath: string | null };

export function EditorPane({ project, filePath }: EditorPaneProps) {
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const dirty = content !== savedContent;

  useEffect(() => {
    if (!project || !filePath) {
      setContent('');
      setSavedContent('');
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    void readProjectFile(project.path, filePath).then((file) => {
      setContent(file.content);
      setSavedContent(file.content);
    }).catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'Não foi possível abrir o arquivo.')).finally(() => setLoading(false));
  }, [filePath, project]);

  const language = useMemo(() => languageFromPath(filePath), [filePath]);
  const save = async () => {
    if (!project || !filePath) return;
    setError('');
    try {
      await writeProjectFile(project.path, filePath, content);
      setSavedContent(content);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível salvar o arquivo.');
    }
  };

  if (!project || !filePath) return <div className="empty-panel"><TriangleAlert size={16} />Selecione um arquivo no Explorer.</div>;

  return <section className="editor-panel">
    <header className="editor-toolbar"><span className="editor-file-name">{filePath}</span><span className="editor-dirty">{dirty ? 'Alterado' : <><Check size={12} />Salvo</>}</span><button className="icon-button" onClick={() => void save()} disabled={!dirty || loading} title="Salvar arquivo"><Save size={14} /></button></header>
    {error && <p className="form-error editor-error">{error}</p>}
    <div className="monaco-frame"><Editor theme="vs-dark" language={language} value={content} onChange={(value) => setContent(value ?? '')} loading="Carregando arquivo…" options={{ minimap: { enabled: false }, fontSize: 12, lineNumbers: 'on', padding: { top: 10 }, wordWrap: 'on', automaticLayout: true, scrollBeyondLastLine: false }} /></div>
  </section>;
}

function languageFromPath(filePath: string | null): string {
  const extension = filePath?.split('.').pop()?.toLowerCase();
  const languages: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', json: 'json', html: 'html', css: 'css', md: 'markdown', py: 'python', rs: 'rust', sql: 'sql', yaml: 'yaml', yml: 'yaml' };
  return languages[extension ?? ''] ?? 'plaintext';
}
