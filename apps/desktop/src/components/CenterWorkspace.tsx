import type { ReactNode } from 'react';
import { FileCode2, LayoutGrid, MessageSquare, SquareTerminal, X } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { EditorPane } from './EditorPane';

export type CenterMode = 'home' | 'canvas' | 'console' | 'chat';
export type CenterTab = { kind: 'mode'; id: CenterMode } | { kind: 'file'; id: string };

type CenterWorkspaceProps = {
  project: Project | null;
  activeTab: CenterTab;
  modeContent: Partial<Record<CenterMode, ReactNode>>;
  openFiles: string[];
  activeFile: string | null;
  diffOriginal: string | null;
  dirtyFiles: Record<string, boolean>;
  onSelectMode: (mode: CenterMode) => void;
  onSelectFile: (path: string) => void;
  onCloseFile: (path: string) => void;
  onDirtyChange: (path: string, dirty: boolean) => void;
  onExitDiff: () => void;
};

const MODE_LABELS: Record<CenterMode, string> = {
  home: 'Início',
  canvas: 'Canvas',
  console: 'Terminal',
  chat: 'Chat',
};

function ModeIcon({ mode }: { mode: CenterMode }) {
  if (mode === 'canvas') return <LayoutGrid className="size-3.5" />;
  if (mode === 'console') return <SquareTerminal className="size-3.5" />;
  if (mode === 'chat') return <MessageSquare className="size-3.5" />;
  return <LayoutGrid className="size-3.5" />;
}

export function CenterWorkspace({
  project,
  activeTab,
  modeContent,
  openFiles,
  activeFile,
  diffOriginal,
  dirtyFiles,
  onSelectMode,
  onSelectFile,
  onCloseFile,
  onDirtyChange,
  onExitDiff,
}: CenterWorkspaceProps) {
  return (
    <main className="cactos-center-workspace">
      <nav className="cactos-center-tabs" aria-label="Abas centrais">
        {(['canvas', 'console', 'chat'] as const).map((mode) => (
          <button
            key={mode}
            onClick={() => onSelectMode(mode)}
            className={`cactos-center-mode-tab ${activeTab.kind === 'mode' && activeTab.id === mode ? 'is-active' : ''}`}
            aria-selected={activeTab.kind === 'mode' && activeTab.id === mode}
          >
            <ModeIcon mode={mode} />
            <span>{MODE_LABELS[mode]}</span>
          </button>
        ))}
        {openFiles.map((filePath) => {
          const fileName = filePath.split('/').pop() ?? filePath;
          const isActive = activeTab.kind === 'file' && activeTab.id === filePath;
          return (
            <div key={filePath} className={`cactos-center-file-tab ${isActive ? 'is-active' : ''}`}>
              <button onClick={() => onSelectFile(filePath)} className="cactos-center-file-select" aria-selected={isActive} title={filePath}>
                <FileCode2 className="size-3.5" />
                <span>{fileName}</span>
                {dirtyFiles[filePath] && <i aria-label="Arquivo modificado" />}
              </button>
              <button onClick={() => onCloseFile(filePath)} className="cactos-center-file-close" aria-label={`Fechar ${fileName}`} title={`Fechar ${fileName}`}><X className="size-3" /></button>
            </div>
          );
        })}
      </nav>

      <div className="cactos-center-content">
        <div className={`cactos-center-mode-content ${activeTab.kind === 'mode' && activeTab.id === 'home' ? 'is-visible' : ''}`} aria-hidden={activeTab.kind !== 'mode' || activeTab.id !== 'home'}>{modeContent.home}</div>
        <div className={`cactos-center-mode-content ${activeTab.kind === 'mode' && activeTab.id === 'canvas' ? 'is-visible' : ''}`} aria-hidden={activeTab.kind !== 'mode' || activeTab.id !== 'canvas'}>{modeContent.canvas}</div>
        <div className={`cactos-center-mode-content ${activeTab.kind === 'mode' && activeTab.id === 'console' ? 'is-visible' : ''}`} aria-hidden={activeTab.kind !== 'mode' || activeTab.id !== 'console'}>{modeContent.console}</div>
        <div className={`cactos-center-mode-content ${activeTab.kind === 'mode' && activeTab.id === 'chat' ? 'is-visible' : ''}`} aria-hidden={activeTab.kind !== 'mode' || activeTab.id !== 'chat'}>{modeContent.chat}</div>

        {openFiles.map((filePath) => (
          <div key={filePath} className={`cactos-center-editor-content ${activeTab.kind === 'file' && activeTab.id === filePath ? 'is-visible' : ''}`} aria-hidden={activeTab.kind !== 'file' || activeTab.id !== filePath}>
            <EditorPane
              project={project}
              filePath={filePath}
              openFiles={openFiles}
              diffOriginal={activeFile === filePath ? diffOriginal : null}
              showTabs={false}
              onSelectFile={onSelectFile}
              onCloseFile={onCloseFile}
              onDirtyChange={(dirty) => onDirtyChange(filePath, dirty)}
              onExitDiff={onExitDiff}
            />
          </div>
        ))}

        {openFiles.length === 0 && activeTab.kind === 'file' && <div className="empty-panel">Selecione um arquivo no Explorador.</div>}
      </div>
    </main>
  );
}
