import { useEffect, useState } from 'react';
import { ChevronRight, FileCode2, FolderTree, GitBranch, Globe2, ListTodo, NotebookPen, Server, TerminalSquare, Bot, X } from 'lucide-react';
import type { Project, Workspace } from '@workflow-ide/shared-types';
import { EditorPane } from './EditorPane';
import { FileExplorer } from './FileExplorer';
import { TerminalPane } from './TerminalPane';
import { GitPanel } from './GitPanel';
import { ProcessPanel } from './ProcessPanel';
import { AgentsPanel } from './AgentsPanel';
import { loadEditorState, saveEditorState } from '../lib/runtime';

const tools = [
  ['Editor', FileCode2], ['Explorer', FolderTree], ['Terminal', TerminalSquare], ['Processos', Server], ['Git', GitBranch], ['Agents', Bot], ['Browser', Globe2], ['Notes', NotebookPen], ['Tasks', ListTodo],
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
  return <aside className={`right-panel ${activeTool !== 'overview' ? 'right-panel-expanded' : ''}`}>
    <header className="panel-titlebar"><div><span className="eyebrow">INSPECTOR</span><h2>{activeTool === 'editor' ? 'Editor' : activeTool === 'explorer' ? 'Explorer' : activeTool === 'terminal' ? 'Terminal' : activeTool === 'processes' ? 'Processos' : activeTool === 'git' ? 'Git' : activeTool === 'agents' ? 'Agentes' : 'Workspace'}</h2></div><button className="icon-button" onClick={onClose} aria-label="Fechar painel"><X size={16} /></button></header>
    <section className="inspector-section"><div className="section-label"><span>ACESSO RÁPIDO</span></div>{tools.map(([label, Icon]) => <button className={`quick-tool ${((label === 'Explorer' && activeTool === 'explorer') || (label === 'Editor' && activeTool === 'editor') || (label === 'Terminal' && activeTool === 'terminal') || (label === 'Processos' && activeTool === 'processes') || (label === 'Git' && activeTool === 'git') || (label === 'Agents' && activeTool === 'agents')) ? 'selected' : ''}`} key={label} onClick={() => { if (label === 'Explorer') onToolChange('explorer'); else if (label === 'Editor') onToolChange('editor'); else if (label === 'Terminal') onToolChange('terminal'); else if (label === 'Processos') onToolChange('processes'); else if (label === 'Git') onToolChange('git'); else if (label === 'Agents') onToolChange('agents'); }}><Icon size={15} /><span>{label}</span><ChevronRight size={14} /></button>)}</section>
    {activeTool === 'explorer' && <FileExplorer project={project} onOpenFile={openFile} />}
    {activeTool === 'editor' && <EditorPane project={project} filePath={activeFile} openFiles={openFiles} diffOriginal={diffOriginal?.path === activeFile ? diffOriginal.content : null} onSelectFile={selectFile} onCloseFile={closeFile} onExitDiff={() => setDiffOriginal(null)} />}
    {activeTool === 'terminal' && <TerminalPane project={project} />}
    {activeTool === 'processes' && <ProcessPanel project={project} />}
    {activeTool === 'git' && <GitPanel project={project} onOpenDiff={openDiff} />}
    {activeTool === 'agents' && <AgentsPanel project={project} />}
    {activeTool === 'overview' && <section className="inspector-section"><div className="section-label"><span>ESTADO</span></div><div className="state-card"><span className="status-dot green" />Canvas sincronizado<div className="muted-text">Layout salvo há poucos segundos</div></div></section>}
  </aside>;
}
