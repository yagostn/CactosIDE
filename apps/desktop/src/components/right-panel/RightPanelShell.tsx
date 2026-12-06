import type { AgentSessionRecord, Project } from '@cactos-ide/shared-types';
import type { RightTab } from '../../stores/right-panel-store';
import { FileExplorer, type PathChange } from './FileExplorer';
import { GitPanel } from './GitPanel';
import { ProcessPanel } from './ProcessPanel';
import { rightTabPanelId } from './RightPanelTabs';
import { AgentUsagePanel } from '../layout/AgentUsagePanel';
import { AgentReviewPanel } from './AgentReviewPanel';
import { ResourcesPanel } from './ResourcesPanel';

type RightPanelShellProps = {
  project: Project | null;
  projects: Project[];
  activeTab: RightTab;
  agentSessions: AgentSessionRecord[];
  onOpenAgents: () => void;
  onOpenFile: (path: string, line?: number) => void;
  onOpenDiff: (path: string, original: string) => void;
  onPathChange: (change: PathChange) => void;
  guardPath?: (path: string) => string | null;
};

/**
 * Corpo do painel direito. Arquivos, Git e Processos ficam montados (ocultos) para preservar
 * expansão, buscas e rascunhos; Agentes consulta o consumo apenas quando sua aba está visível.
 */
export function RightPanelShell({ project, projects, activeTab, agentSessions, onOpenAgents, onOpenFile, onOpenDiff, onPathChange, guardPath }: RightPanelShellProps) {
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
      {panel('resources', <ResourcesPanel active={activeTab === 'resources'} />)}
      {panel('agents', activeTab === 'agents' ? <AgentUsagePanel project={project} sessions={agentSessions} onOpenSettings={onOpenAgents} /> : null)}
      {panel('review', <AgentReviewPanel project={project} sessions={agentSessions} active={activeTab === 'review'} />)}
    </div>
  );
}
