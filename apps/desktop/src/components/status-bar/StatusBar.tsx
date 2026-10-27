import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Download, GitBranch, SquareTerminal } from 'lucide-react';
import type { AgentSessionRecord, Project } from '@cactos-ide/shared-types';
import { formatShortcut } from '../../lib/platform';
import { selectRepo, useRepoStatus } from '../../stores/repo-status-store';
import { branchState } from '../right-panel/git-model';
import { AgentQuotaItem } from './AgentQuotaItem';
import { HostIndicator } from './HostIndicator';
import { StatusOverflow } from './StatusOverflow';
import { describeQuota, fitItems } from './status-model';
import { useStatusPrefs } from './status-prefs';
import { useAgentStatuses } from './use-agent-statuses';

type StatusBarProps = {
  project: Project | null;
  agentSessions: AgentSessionRecord[];
  terminalCount: number;
  nodeCount: number;
  edgeCount: number;
  updateVersion: string | null;
  onOpenGit: () => void;
  onOpenUpdate: () => void;
  onOpenHosts: () => void;
  onOpenSshTerminal: (connectionId: string) => void;
};

type BarItem = { id: string; label: string; node: ReactNode; onSelect?: () => void };
const GAP = 4;
const MORE_WIDTH = 32;

/** Barra inferior de uma linha: host, branch, agentes/cotas reais, alertas e contadores, com overflow responsivo. */
export function StatusBar({ project, agentSessions, terminalCount, nodeCount, edgeCount, updateVersion, onOpenGit, onOpenUpdate, onOpenHosts, onOpenSshTerminal }: StatusBarProps) {
  const { prefs, toggle } = useStatusPrefs();
  const repo = useRepoStatus(selectRepo(project?.id ?? null));
  const refreshRepo = useRepoStatus((state) => state.refresh);
  const { statuses, loading, checkedAt, refresh } = useAgentStatuses(project, agentSessions);
  const containerRef = useRef<HTMLDivElement>(null);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [measuring, setMeasuring] = useState(true);

  useEffect(() => {
    if (project && !repo.status && !repo.loading && !repo.error) void refreshRepo(project);
  }, [project, repo.status, repo.loading, repo.error, refreshRepo]);

  const branch = branchState(repo.status?.branch);
  const conflicts = repo.status?.changes.filter((change) => change.conflicted).length ?? 0;
  const items = useMemo<BarItem[]>(() => {
    const list: BarItem[] = [];
    if (prefs.host) list.push({ id: 'host', label: 'Host', node: <HostIndicator project={project} onManageHosts={onOpenHosts} onOpenSshTerminal={onOpenSshTerminal} /> });
    if (prefs.branch && project)
      list.push({
        id: 'branch',
        label: `${project.name} · ${repo.status ? (branch.type === 'detached' ? 'HEAD desanexado' : branch.branch) : 'sem Git'}`,
        onSelect: onOpenGit,
        node: (
          <button type="button" className="cx-status-item" onClick={onOpenGit} title="Abrir o painel Git" aria-label={`Projeto ${project.name}, ${repo.status ? (branch.type === 'detached' ? 'HEAD desanexado' : `branch ${branch.branch}`) : 'sem Git'}. Abrir painel Git`}>
            <GitBranch size={12} aria-hidden />
            <span className="cx-truncate cx-status-branch">{project.name}{repo.status ? ` · ${branch.type === 'detached' ? 'HEAD' : branch.branch}` : ''}</span>
            {(repo.status?.ahead ?? 0) > 0 && <span className="cx-status-sync"><ArrowUp size={10} aria-hidden />{repo.status?.ahead}</span>}
            {(repo.status?.behind ?? 0) > 0 && <span className="cx-status-sync"><ArrowDown size={10} aria-hidden />{repo.status?.behind}</span>}
            {(repo.status?.changes.length ?? 0) > 0 && <span className="cx-status-changes">{repo.status?.changes.length}</span>}
          </button>
        ),
      });
    if (prefs.agents)
      for (const status of statuses.filter((item) => item.installed || item.runningSessions > 0))
        list.push({ id: `agent:${status.id}`, label: `${status.name} · ${describeQuota(status).label}`, node: <AgentQuotaItem status={status} checkedAt={checkedAt} loading={loading} onRefresh={() => void refresh()} /> });
    if (prefs.alerts) {
      if (conflicts > 0)
        list.push({ id: 'alert:conflicts', label: `${conflicts} conflito(s) de merge`, onSelect: onOpenGit, node: <button type="button" className="cx-status-item cx-status-alert" onClick={onOpenGit} title="Há arquivos em conflito de merge"><AlertTriangle size={12} aria-hidden /> {conflicts} conflito{conflicts === 1 ? '' : 's'}</button> });
      if (updateVersion)
        list.push({ id: 'alert:update', label: `Atualização ${updateVersion} disponível`, onSelect: onOpenUpdate, node: <button type="button" className="cx-status-item cx-status-alert" onClick={onOpenUpdate} title={`Versão ${updateVersion} disponível`}><Download size={12} aria-hidden /> Atualização {updateVersion}</button> });
    }
    if (prefs.counts)
      list.push({ id: 'counts', label: `Terminais: ${terminalCount} · ${nodeCount} nós`, node: <span className="cx-status-item cx-status-static" title="Terminais abertos neste projeto e nós do canvas"><SquareTerminal size={12} aria-hidden />{terminalCount} · {nodeCount} nós / {edgeCount} conexões</span> });
    return list;
  }, [prefs, project, repo.status, branch, conflicts, statuses, checkedAt, loading, refresh, terminalCount, nodeCount, edgeCount, updateVersion, onOpenGit, onOpenUpdate, onOpenHosts, onOpenSshTerminal]);

  const itemsKey = items.map((item) => item.id).join('|');
  // Remede quando muda a largura ou o conjunto de itens.
  useEffect(() => {
    setMeasuring(true);
    const node = containerRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setMeasuring(true));
    observer.observe(node);
    return () => observer.disconnect();
  }, [itemsKey]);

  useLayoutEffect(() => {
    if (!measuring) return;
    const node = containerRef.current;
    if (!node) return;
    // Sem layout (janela oculta, ex.: tela de configurações aberta): mostra tudo e remede ao reaparecer.
    if (node.clientWidth === 0) {
      setHiddenIds((current) => (current.length ? [] : current));
      setMeasuring(false);
      return;
    }
    const widths = [...node.querySelectorAll<HTMLElement>('[data-bar-item]')].map((element) => ({ id: element.dataset.barItem ?? '', width: element.offsetWidth }));
    const { hidden } = fitItems(widths, node.clientWidth, GAP, MORE_WIDTH);
    setHiddenIds((current) => (current.join('|') === hidden.join('|') ? current : hidden));
    setMeasuring(false);
  }, [measuring, items]);

  const visibleItems = measuring ? items : items.filter((item) => !hiddenIds.includes(item.id));
  const hiddenItems = measuring ? [] : items.filter((item) => hiddenIds.includes(item.id));

  return (
    <footer className="cx-statusbar" aria-label="Barra de status">
      <div ref={containerRef} className="cx-status-items">
        {visibleItems.map((item) => <div key={item.id} data-bar-item={item.id} className="cx-status-cell">{item.node}</div>)}
      </div>
      <StatusOverflow hidden={hiddenItems.map(({ id, label, onSelect }) => ({ id, label, onSelect }))} prefs={prefs} onToggle={toggle} />
      <span className="cx-statusbar-hint">{formatShortcut('Mod', 'K')} comandos</span>
    </footer>
  );
}
