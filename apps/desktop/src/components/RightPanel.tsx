import { useState } from 'react';
import { useEffect } from 'react';
import { ChevronRight, FileCode2, FolderTree, GitBranch, Globe2, ListTodo, NotebookPen, TerminalSquare, X } from 'lucide-react';
import type { Project } from '@workflow-ide/shared-types';
import { EditorPane } from './EditorPane';
import { FileExplorer } from './FileExplorer';
import { TerminalPane } from './TerminalPane';
import { GitPanel } from './GitPanel';

const tools = [
  ['Editor', FileCode2], ['Explorer', FolderTree], ['Terminal', TerminalSquare], ['Git', GitBranch], ['Agents', FileCode2], ['Browser', Globe2], ['Notes', NotebookPen], ['Tasks', ListTodo],
] as const;

export type RightTool = 'overview' | 'explorer' | 'editor' | 'terminal' | 'git';

type RightPanelProps = { open: boolean; onClose: () => void; project: Project | null; activeTool: RightTool; onToolChange: (tool: RightTool) => void };

export function RightPanel({ open, onClose, project, activeTool, onToolChange }: RightPanelProps) {
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [openFiles, setOpenFiles] = useState<string[]>([]);
  useEffect(() => { setActiveFile(null); setOpenFiles([]); }, [project?.id]);
  if (!open) return null;
  const openFile = (filePath: string) => {
    setOpenFiles((files) => files.includes(filePath) ? files : [...files, filePath]);
    setActiveFile(filePath);
    onToolChange('editor');
  };
  const closeFile = (filePath: string) => {
    setOpenFiles((files) => {
      const next = files.filter((file) => file !== filePath);
      if (activeFile === filePath) setActiveFile(next[next.length - 1] ?? null);
      return next;
    });
  };
  return <aside className={`right-panel ${activeTool !== 'overview' ? 'right-panel-expanded' : ''}`}>
    <header className="panel-titlebar"><div><span className="eyebrow">INSPECTOR</span><h2>{activeTool === 'editor' ? 'Editor' : activeTool === 'explorer' ? 'Explorer' : activeTool === 'terminal' ? 'Terminal' : activeTool === 'git' ? 'Git' : 'Workspace'}</h2></div><button className="icon-button" onClick={onClose} aria-label="Fechar painel"><X size={16} /></button></header>
    <section className="inspector-section"><div className="section-label"><span>ACESSO RÁPIDO</span></div>{tools.map(([label, Icon]) => <button className={`quick-tool ${((label === 'Explorer' && activeTool === 'explorer') || (label === 'Editor' && activeTool === 'editor') || (label === 'Terminal' && activeTool === 'terminal') || (label === 'Git' && activeTool === 'git')) ? 'selected' : ''}`} key={label} onClick={() => { if (label === 'Explorer') onToolChange('explorer'); else if (label === 'Editor') onToolChange('editor'); else if (label === 'Terminal') onToolChange('terminal'); else if (label === 'Git') onToolChange('git'); }}><Icon size={15} /><span>{label}</span><ChevronRight size={14} /></button>)}</section>
    {activeTool === 'explorer' && <FileExplorer project={project} onOpenFile={openFile} />}
    {activeTool === 'editor' && <EditorPane project={project} filePath={activeFile} openFiles={openFiles} onSelectFile={setActiveFile} onCloseFile={closeFile} />}
    {activeTool === 'terminal' && <TerminalPane project={project} />}
    {activeTool === 'git' && <GitPanel project={project} />}
    {activeTool === 'overview' && <section className="inspector-section"><div className="section-label"><span>ESTADO</span></div><div className="state-card"><span className="status-dot green" />Canvas sincronizado<div className="muted-text">Layout salvo há poucos segundos</div></div></section>}
  </aside>;
}
