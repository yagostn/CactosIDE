import type { Project } from '@cactos-ide/shared-types';
import type { RightTab } from '../../stores/right-panel-store';
import { FileExplorer, type PathChange } from './FileExplorer';
import { GitPanel } from './GitPanel';
import { ProcessPanel } from './ProcessPanel';
import { rightTabPanelId } from './RightPanelTabs';

type RightPanelShellProps = {
  project: Project | null;
  projects: Project[];
  activeTab: RightTab;
  onOpenFile: (path: string, line?: number) => void;
  onOpenDiff: (path: string, original: string) => void;
  onPathChange: (change: PathChange) => void;
  guardPath?: (path: string) => string | null;
};

/**
 * Corpo do painel direito. As três abas ficam montadas (ocultas) para preservar a expansão da árvore,
 * buscas e rascunhos; cada uma recebe `active` e só atualiza/consulta quando está visível.
 */
export function RightPanelShell({ project, projects, activeTab, onOpenFile, onOpenDiff, onPathChange, guardPath }: RightPanelShellProps) {
  const panel = (tab: RightTab, content: React.ReactNode) => (
    <div role="tabpanel" id={rightTabPanelId(tab)} aria-labelledby={`tab-${tab}`} hidden={activeTab !== tab} className="cx-rightpanel-page">
      {content}
    </div>
  );
  return (
    <div className="cx-right-body">
      {panel('files', <FileExplorer project={project} active={activeTab === 'files'} onOpenFile={onOpenFile} onPathChange={onPathChange} guardPath={guardPath} />)}
      {panel('git', <GitPanel project={project} active={activeTab === 'git'} onOpenDiff={onOpenDiff} onOpenFile={onOpenFile} />)}
      {panel('processes', <ProcessPanel project={project} projects={projects} active={activeTab === 'processes'} />)}
    </div>
  );
}
