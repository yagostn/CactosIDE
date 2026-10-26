const AGENT_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  anthropic: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  google: 'Gemini CLI',
};
const AGENT_LOGOS: Record<string, string> = {
  claude: '/logos/claude-ai-icon.svg',
  anthropic: '/logos/claude-ai-icon.svg',
  codex: '/logos/openai_dark.svg',
  gemini: '/logos/gemini.svg',
  google: '/logos/gemini.svg',
};

export const agentDisplayName = (agentId: string): string => AGENT_NAMES[agentId.toLowerCase()] ?? agentId;
export const agentLogo = (agentId: string): string | null => AGENT_LOGOS[agentId.toLowerCase()] ?? null;

/** Host de um projeto: 'local' ou o id da conexão SSH embutido em ssh://<id>/… */
export function projectHostId(projectPath: string): string {
  return projectPath.match(/^ssh:\/\/([^/]+)/)?.[1] ?? 'local';
}

export const basename = (path: string): string => path.replace(/\/+$/, '').split('/').pop() || path;
export const samePath = (a: string, b: string): boolean => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
