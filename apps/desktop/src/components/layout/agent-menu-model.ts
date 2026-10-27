import type { Project, Workspace } from '@cactos-ide/shared-types';
import type { NewTab, WorkspaceTab } from '../../stores/workspace-tabs-store';
import { buildAgentCommand } from '../../lib/agent-command';
import { defaultHostSettings, isEnabled, type HostAgentSettings } from '../../lib/agent-settings';
import type { ShellFlavor } from '../canvas/shell-command';

export type AgentAvailability = 'checking' | 'installed' | 'missing' | 'error' | 'disabled';
export type MenuAgent = { id: string; name: string; availability: AgentAvailability; version: string | null; path: string | null };

export type MenuSections = { available: MenuAgent[]; unavailable: MenuAgent[] };

/** Instalados (e ainda em verificação) primeiro, na ordem do catálogo; não instalados, desativados e com erro ficam recolhidos. */
export function sectionAgents(agents: MenuAgent[]): MenuSections {
  const usable = (agent: MenuAgent) => agent.availability === 'installed' || agent.availability === 'checking';
  return { available: agents.filter(usable), unavailable: agents.filter((agent) => !usable(agent)) };
}

/** Título único da aba: "Claude Code", "Claude Code 2"... considerando as abas já abertas do mesmo agente. */
export function nextAgentTitle(name: string, existingTitles: string[]): string {
  const taken = new Set(existingTitles);
  if (!taken.has(name)) return name;
  for (let n = 2; ; n += 1) if (!taken.has(`${name} ${n}`)) return `${name} ${n}`;
}

/**
 * Aba de um agente CLI: terminal (PTY próprio) no projeto ativo. `launch` pede a inicialização no primeiro PTY.
 * Devolve null quando não há projeto local (agentes locais não se aplicam a projetos remotos).
 */
export function buildAgentTab(project: Project | null, workspace: Workspace | null, agent: { id: string; name: string; path: string }, tabs: WorkspaceTab[], host: HostAgentSettings = defaultHostSettings(), flavor: ShellFlavor = 'posix'): NewTab | null {
  if (!project || project.path.startsWith('ssh://')) return null;
  if (!isEnabled(host, agent.id)) return null;
  const command = buildAgentCommand(agent.id, host, agent.path, flavor);
  const sameAgent = tabs.filter((tab) => tab.kind === 'terminal' && tab.projectId === project.id && tab.agentId === agent.id).map((tab) => tab.title);
  return {
    kind: 'terminal',
    projectId: project.id,
    workspaceId: workspace?.id ?? null,
    title: nextAgentTitle(agent.name, sameAgent),
    cwd: null,
    sshConnectionId: null,
    sessionId: null,
    agentId: agent.id,
    agentExecutable: command?.executable ?? agent.path,
    agentArgs: command?.args ?? [],
    launch: true,
  };
}
