import { buildAgentTab } from '../components/layout/agent-menu-model';
import { useIdeStore } from '../stores/ide-store';
import { useWorkspaceTabs } from '../stores/workspace-tabs-store';
import { hostSettings, isEnabled, readAgentSettings } from './agent-settings';
import { desktopOs } from './platform';

/**
 * Abre o agente numa nova aba de terminal (PTY real) no projeto ativo, com as configurações da central de agentes.
 * Devolve a mensagem de erro, ou null quando a aba foi aberta.
 */
export function openAgentTabNow(agent: { id: string; name: string; path: string }, cwd?: string | null): string | null {
  const { activeProject: project, activeWorkspace: workspace } = useIdeStore.getState();
  const host = hostSettings(readAgentSettings(), 'local');
  if (!isEnabled(host, agent.id)) return `${agent.name} está desativado em Configurações → Agentes.`;
  const input = buildAgentTab(project, workspace, agent, useWorkspaceTabs.getState().tabs, host, desktopOs === 'windows' ? 'powershell' : 'posix');
  if (!input) return 'Abra um projeto local para iniciar um agente em uma nova aba.';
  useWorkspaceTabs.getState().open(cwd ? { ...input, cwd } : input);
  return null;
}
