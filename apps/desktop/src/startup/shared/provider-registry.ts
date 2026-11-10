/**
 * Registro central de agentes de IA e integrações: nome, fornecedor, ícone e instruções oficiais.
 * Só os três logos de agentes que já fazem parte do repositório (`public/logos`) são usados como imagem;
 * os demais caem no ícone neutro com iniciais, sem baixar nem redesenhar marcas de terceiros.
 */
export type AgentMeta = { id: string; name: string; vendor: string; icon: string | null; docs: string | null };

export const AGENT_REGISTRY: AgentMeta[] = [
  { id: 'claude', name: 'Claude Code', vendor: 'Anthropic', icon: '/logos/claude-ai-icon.svg', docs: 'https://docs.claude.com/en/docs/claude-code/overview' },
  { id: 'codex', name: 'Codex CLI', vendor: 'OpenAI', icon: '/logos/openai_dark.svg', docs: 'https://github.com/openai/codex' },
  { id: 'gemini', name: 'Gemini CLI', vendor: 'Google', icon: '/logos/gemini.svg', docs: 'https://github.com/google-gemini/gemini-cli' },
  { id: 'cursor-agent', name: 'Cursor Agent CLI', vendor: 'Cursor', icon: null, docs: 'https://cursor.com/cli' },
  { id: 'copilot', name: 'GitHub Copilot CLI', vendor: 'GitHub', icon: null, docs: 'https://github.com/features/copilot/cli' },
  { id: 'antigravity', name: 'Antigravity', vendor: 'Google', icon: null, docs: 'https://antigravity.google' },
  { id: 'kiro-cli', name: 'Kiro CLI', vendor: 'Kiro', icon: null, docs: 'https://kiro.dev/cli' },
  { id: 'opencode', name: 'OpenCode', vendor: 'OpenCode', icon: null, docs: 'https://opencode.ai' },
];

export const agentMeta = (id: string): AgentMeta | null => AGENT_REGISTRY.find((agent) => agent.id === id) ?? null;

export type IntegrationMeta = { id: 'github'; name: string; description: string; scopes: string };

export const INTEGRATION_REGISTRY: IntegrationMeta[] = [
  { id: 'github', name: 'GitHub', description: 'Repositórios, branches e pull requests.', scopes: 'Usa a autenticação do GitHub CLI instalada no computador.' },
];

export const integrationMeta = (id: string): IntegrationMeta | null => INTEGRATION_REGISTRY.find((item) => item.id === id) ?? null;

export function initialsOf(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toLocaleUpperCase();
}
