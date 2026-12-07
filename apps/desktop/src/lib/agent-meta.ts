import { readAgentSettings } from './agent-settings';
import { iconUrl } from './custom-agent-icons';

const AGENT_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  anthropic: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  google: 'Gemini CLI',
  copilot: 'GitHub Copilot CLI',
  'cursor-agent': 'Cursor Agent CLI',
  'kiro-cli': 'Kiro CLI',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
  goose: 'Goose',
  'qwen-code': 'Qwen Code',
  amp: 'Amp',
  grok: 'Grok CLI',
  'trae-agent': 'Trae Agent',
  aider: 'Aider',
  droid: 'Droid',
  cline: 'Cline CLI',
  'mistral-vibe': 'Mistral Vibe',
};
const AGENT_LOGOS: Record<string, string> = {
  claude: '/logos/claude-ai-icon.svg',
  anthropic: '/logos/claude-ai-icon.svg',
  codex: '/logos/openai_dark.svg',
  gemini: '/logos/gemini.svg',
  google: '/logos/gemini.svg',
  // Marcas de terceiros usadas só para identificar a CLI (ver public/logos/NOTICE.txt). color-* têm cor própria;
  // mono-* são brancos (a marca é monocromática) e invertidos nos temas claros.
  copilot: '/logos/color-githubcopilot.svg',
  'cursor-agent': '/logos/mono-cursor.svg',
  'kiro-cli': '/logos/color-kiro.svg',
  opencode: '/logos/mono-opencode.svg',
  antigravity: '/logos/color-antigravity.svg',
  goose: '/logos/mono-goose.svg',
  'qwen-code': '/logos/color-qwen.svg',
  amp: '/logos/color-amp.svg',
  grok: '/logos/mono-grok.svg',
  'trae-agent': '/logos/color-trae.svg',
  cline: '/logos/mono-cline.svg',
  'mistral-vibe': '/logos/color-mistral.svg',
  aider: '/logos/color-aider.png',
  droid: '/logos/color-droid.svg',
};

/** Agente personalizado (qualquer host) pelo id; as configurações já passam por validação ao serem lidas. */
const customAgent = (agentId: string) => (agentId.startsWith('custom-') ? Object.values(readAgentSettings().hosts).flatMap((host) => host.custom).find((agent) => agent.id === agentId) ?? null : null);

export const agentDisplayName = (agentId: string): string => AGENT_NAMES[agentId.toLowerCase()] ?? customAgent(agentId)?.name ?? agentId;
export const agentLogo = (agentId: string): string | null => {
  const builtin = AGENT_LOGOS[agentId.toLowerCase()];
  if (builtin) return builtin;
  const custom = customAgent(agentId);
  return custom ? iconUrl(custom.icon) : null;
};

/** Host de um projeto: 'local' ou o id da conexão SSH embutido em ssh://<id>/… */
export function projectHostId(projectPath: string): string {
  return projectPath.match(/^ssh:\/\/([^/]+)/)?.[1] ?? 'local';
}

export const basename = (path: string): string => path.replace(/\/+$/, '').split('/').pop() || path;
export const samePath = (a: string, b: string): boolean => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
