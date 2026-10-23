import { useEffect, useState } from 'react';
import { FileCode2, FolderTree, GitBranch, Globe2, ListTodo, NotebookPen, Server, TerminalSquare, Bot, X } from 'lucide-react';
import type { Project, Workspace } from '@workflow-ide/shared-types';
import { EditorPane } from './EditorPane';
import { FileExplorer } from './FileExplorer';
import { TerminalPane } from './TerminalPane';
import { GitPanel } from './GitPanel';
import { ProcessPanel } from './ProcessPanel';
import { AgentsPanel } from './AgentsPanel';
import { loadEditorState, saveEditorState } from '../lib/runtime';

const tools = [
  ['editor', 'Código', FileCode2], ['explorer', 'Explorer', FolderTree], ['terminal', 'Terminal', TerminalSquare], ['processes', 'Processos', Server], ['git', 'Git', GitBranch], ['agents', 'Agentes', Bot], ['browser', 'Browser', Globe2], ['notes', 'Notas', NotebookPen], ['tasks', 'Tarefas', ListTodo],
] as const;

export type RightTool = 'overview' | 'explorer' | 'editor' | 'terminal' | 'processes' | 'git' | 'agents';

type RightPanelProps = { open: boolean; onClose: () => void; project: Project | null; workspace: Workspace | null; activeTool: RightTool; onToolChange: (tool: RightTool) => void };

export function RightPanel({ open, onClose, project, workspace, activeTool, onToolChange }: RightPanelProps) {
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [openFiles, setOpenFiles] = useState<string[]>([]);
  const [diffOriginal, setDiffOriginal] = useState<{ path: string; content: string } | null>(null);
  const [editorStateLoaded, setEditorStateLoaded] = useState(false);
  useEffect(() => { setActiveFile(null); setOpenFiles([]); setDiffOriginal(null); }, [project?.id]);
  useEffect(() => {
    let cancelled = false;
    setEditorStateLoaded(false);
    setDiffOriginal(null);
    if (!workspace) {
      setActiveFile(null);
      setOpenFiles([]);
      setDiffOriginal(null);
      setEditorStateLoaded(true);
      return () => { cancelled = true; };
    }
    void loadEditorState(workspace.id).then((saved) => {
      if (cancelled) return;
      setOpenFiles(saved?.openFiles ?? []);
      setActiveFile(saved?.activeFile ?? saved?.openFiles[0] ?? null);
    }).catch(() => {
      if (!cancelled) { setOpenFiles([]); setActiveFile(null); }
    }).finally(() => { if (!cancelled) setEditorStateLoaded(true); });
    return () => { cancelled = true; };
  }, [workspace?.id]);
  useEffect(() => {
    if (!workspace || !editorStateLoaded) return;
    void saveEditorState(workspace.id, { openFiles, activeFile });
  }, [activeFile, editorStateLoaded, openFiles, workspace?.id]);
  useEffect(() => {
    const listener = (event: Event) => {
      const path = (event as CustomEvent<{ path?: string }>).detail?.path;
      if (!path) return;
      setOpenFiles((files) => files.includes(path) ? files : [...files, path]);
      setActiveFile(path);
      setDiffOriginal(null);
      onToolChange('editor');
    };
    window.addEventListener('workflow-ide:open-file', listener);
    return () => window.removeEventListener('workflow-ide:open-file', listener);
  }, [onToolChange]);
  if (!open) return null;
  const openFile = (filePath: string) => {
    setOpenFiles((files) => files.includes(filePath) ? files : [...files, filePath]);
    setActiveFile(filePath);
    setDiffOriginal(null);
    onToolChange('editor');
  };
  const openDiff = (filePath: string, original: string) => {
    setOpenFiles((files) => files.includes(filePath) ? files : [...files, filePath]);
    setActiveFile(filePath);
    setDiffOriginal({ path: filePath, content: original });
    onToolChange('editor');
  };
  const selectFile = (filePath: string) => { setActiveFile(filePath); setDiffOriginal(null); };
  const closeFile = (filePath: string) => {
    setOpenFiles((files) => {
      const next = files.filter((file) => file !== filePath);
      if (activeFile === filePath) { setActiveFile(next[next.length - 1] ?? null); setDiffOriginal(null); }
      return next;
    });
  };
  const title = activeTool === 'editor' ? 'Código' : activeTool === 'explorer' ? 'Explorer' : activeTool === 'terminal' ? 'Terminal' : activeTool === 'processes' ? 'Processos' : activeTool === 'git' ? 'Git' : activeTool === 'agents' ? 'Agentes' : 'Workspace';
  return <aside className="right-panel">
    <header className="right-panel-toolbar">
      <div className="right-tool-tabs">{tools.map(([tool, label, Icon]) => <button className={`right-tool-tab ${tool === activeTool ? 'selected' : ''}`} key={tool} title={label} aria-label={label} disabled={tool === 'browser' || tool === 'notes' || tool === 'tasks'} onClick={() => onToolChange(tool as RightTool)}><Icon size={15} /></button>)}</div>
      <button className="icon-button" onClick={onClose} aria-label="Fechar painel"><X size={15} /></button>
    </header>
    <div className="right-panel-heading"><strong>{title}</strong><span>{project?.name ?? 'Nenhum projeto'}</span></div>
    {activeTool === 'explorer' && <FileExplorer project={project} onOpenFile={openFile} />}
    {activeTool === 'editor' && <EditorPane project={project} filePath={activeFile} openFiles={openFiles} diffOriginal={diffOriginal?.path === activeFile ? diffOriginal.content : null} onSelectFile={selectFile} onCloseFile={closeFile} onExitDiff={() => setDiffOriginal(null)} />}
    {activeTool === 'terminal' && <TerminalPane project={project} />}
    {activeTool === 'processes' && <ProcessPanel project={project} />}
    {activeTool === 'git' && <GitPanel project={project} onOpenDiff={openDiff} />}
    {activeTool === 'agents' && <AgentsPanel project={project} />}
    {activeTool === 'overview' && <section className="inspector-section"><div className="section-label"><span>ESTADO</span></div><div className="state-card"><span className="status-dot green" /> Canvas sincronizado<div className="muted-text">Layout salvo localmente e pronto para edição.</div></div><div className="section-label"><span>ATALHOS</span></div><p className="muted-text">Escolha uma ferramenta na barra acima para abrir código, terminal, Git ou agentes.</p></section>}
  </aside>;
}
