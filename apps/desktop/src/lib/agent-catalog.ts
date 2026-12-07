/**
 * Catálogo ÚNICO de agentes CLI da Cactos IDE: metadados, instalação, login e o que cada CLI realmente suporta
 * para os quatro modos de permissão. Os argumentos de permissão abaixo foram conferidos no `--help` das CLIs
 * instaladas (claude, codex, gemini, copilot, cursor-agent, kiro-cli, agy). Agentes marcados `verified: false`
 * só têm documentação e o modo "Configurações próprias": nada é inferido sem confirmação.
 *
 * Interface, botão "+" e Canvas leem DAQUI; para suportar outro agente basta acrescentar uma entrada.
 */
export type PermissionMode = 'own' | 'ask' | 'auto' | 'full';
export const PERMISSION_MODES: readonly PermissionMode[] = ['own', 'ask', 'auto', 'full'];

export const PERMISSION_LABEL: Record<PermissionMode, { title: string; description: string }> = {
  own: { title: 'Configurações próprias', description: 'Usa as permissões configuradas diretamente no agente.' },
  ask: { title: 'Pedir aprovação', description: 'O agente solicita autorização antes de executar ações que exigem confirmação.' },
  auto: { title: 'Aprovar automaticamente', description: 'Reduz as solicitações de confirmação dentro dos limites de segurança do próprio agente.' },
  full: { title: 'Acesso total', description: 'Permite executar ações com as permissões mais amplas que o agente oferece.' },
};

/** Argumentos que implementam o modo; `null` = a CLI não oferece esse nível (nada é improvisado). */
export type ModeSupport = { args: readonly string[]; note?: string } | null;
export type OsName = 'macos' | 'windows' | 'linux';

export type InstallMethod = { label: string; command: string | null; note?: string };

export type AgentDefinition = {
  id: string;
  name: string;
  vendor: string;
  description: string;
  /** principal = catálogo padrão; secundario = só aparece se já estiver instalado; personalizado = cadastrado pelo usuário. */
  category: 'principal' | 'secundario' | 'personalizado';
  /** Nome do executável (sem caminho); no Windows a resolução acrescenta .exe/.cmd. */
  executable: string;
  /** Argumentos fixos antes dos de permissão (ex.: subcomando `chat`). */
  baseArgs: readonly string[];
  os: readonly OsName[];
  docsUrl: string;
  install: readonly InstallMethod[];
  /** Comando de login oficial (executado pelo usuário no terminal); null = login é interativo na 1ª execução. */
  loginArgs: readonly string[] | null;
  /** Comando que apenas consulta o login (só o código de saída é usado; saída descartada). */
  statusArgs: readonly string[] | null;
  modes: Record<PermissionMode, ModeSupport>;
  /** Confirmado no `--help` de uma CLI instalada nesta máquina. */
  verified: boolean;
};

const ALL_OS: readonly OsName[] = ['macos', 'windows', 'linux'];
const own: ModeSupport = { args: [] };

/** Fora das opções da IDE. Conversas antigas continuam legíveis. */
export const REMOVED_AGENTS: readonly string[] = ['gemini'];

const DEFINITIONS: readonly AgentDefinition[] = [
  {
    id: 'claude', name: 'Claude Code', vendor: 'Anthropic', description: 'Agente de código da Anthropic no terminal.', category: 'principal',
    executable: 'claude', baseArgs: [], os: ALL_OS, docsUrl: 'https://docs.claude.com/en/docs/claude-code/overview',
    install: [{ label: 'npm (oficial)', command: 'npm install -g @anthropic-ai/claude-code' }],
    loginArgs: ['auth', 'login'], statusArgs: ['auth', 'status'], verified: true,
    modes: { own, ask: { args: ['--permission-mode', 'manual'] }, auto: { args: ['--permission-mode', 'acceptEdits'], note: 'Aprova edições de arquivos; comandos continuam pedindo confirmação.' }, full: { args: ['--dangerously-skip-permissions'] } },
  },
  {
    id: 'codex', name: 'OpenAI Codex CLI', vendor: 'OpenAI', description: 'Agente de código da OpenAI no terminal.', category: 'principal',
    executable: 'codex', baseArgs: [], os: ALL_OS, docsUrl: 'https://github.com/openai/codex',
    install: [{ label: 'npm (oficial)', command: 'npm install -g @openai/codex' }, { label: 'Homebrew', command: 'brew install --cask codex' }],
    loginArgs: ['login'], statusArgs: ['login', 'status'], verified: true,
    modes: { own, ask: { args: ['--ask-for-approval', 'on-request', '--sandbox', 'workspace-write'] }, auto: { args: ['--ask-for-approval', 'never', '--sandbox', 'workspace-write'], note: 'Sem pedir confirmação, mas dentro do sandbox de escrita no projeto.' }, full: { args: ['--dangerously-bypass-approvals-and-sandbox'] } },
  },
  {
    id: 'gemini', name: 'Gemini CLI', vendor: 'Google', description: 'Agente de código do Google no terminal.', category: 'principal',
    executable: 'gemini', baseArgs: [], os: ALL_OS, docsUrl: 'https://github.com/google-gemini/gemini-cli',
    install: [{ label: 'npm (oficial)', command: 'npm install -g @google/gemini-cli' }],
    loginArgs: null, statusArgs: null, verified: true,
    modes: { own, ask: { args: ['--approval-mode', 'default'] }, auto: { args: ['--approval-mode', 'auto_edit'], note: 'Aprova as ferramentas de edição; o restante continua pedindo.' }, full: { args: ['--approval-mode', 'yolo'] } },
  },
  {
    id: 'copilot', name: 'GitHub Copilot CLI', vendor: 'GitHub', description: 'Agente de código do GitHub Copilot no terminal.', category: 'principal',
    executable: 'copilot', baseArgs: [], os: ALL_OS, docsUrl: 'https://github.com/features/copilot/cli',
    install: [{ label: 'npm (oficial)', command: 'npm install -g @github/copilot' }, { label: 'Homebrew', command: 'brew install copilot-cli' }],
    loginArgs: ['login'], statusArgs: null, verified: true,
    modes: { own, ask: { args: [], note: 'É o comportamento padrão da CLI: pede aprovação.' }, auto: null, full: { args: ['--allow-all-tools', '--allow-all-paths'] } },
  },
  {
    id: 'cursor-agent', name: 'Cursor Agent CLI', vendor: 'Cursor', description: 'Agente do Cursor no terminal.', category: 'principal',
    executable: 'cursor-agent', baseArgs: [], os: ['macos', 'linux', 'windows'], docsUrl: 'https://cursor.com/cli',
    install: [{ label: 'Instalador oficial', command: null, note: 'O instalador oficial é um script remoto; siga as instruções da documentação.' }],
    loginArgs: ['login'], statusArgs: ['status'], verified: true,
    modes: { own, ask: { args: ['--sandbox', 'enabled'] }, auto: { args: ['--sandbox', 'enabled', '--force'], note: 'Comandos liberados dentro do sandbox.' }, full: { args: ['--force', '--sandbox', 'disabled'] } },
  },
  {
    id: 'kiro-cli', name: 'Kiro CLI', vendor: 'AWS', description: 'Agente da AWS (Kiro) no terminal.', category: 'principal',
    executable: 'kiro-cli', baseArgs: ['chat'], os: ['macos', 'linux'], docsUrl: 'https://kiro.dev/cli',
    install: [{ label: 'Instalador oficial', command: null, note: 'Siga as instruções da documentação oficial.' }],
    loginArgs: ['login'], statusArgs: ['whoami'], verified: true,
    modes: { own, ask: { args: [], note: 'É o comportamento padrão do chat: pede confirmação.' }, auto: { args: ['--trust-tools=fs_read,fs_write'], note: 'Confia só na leitura e escrita de arquivos.' }, full: { args: ['--trust-all-tools'] } },
  },
  {
    id: 'opencode', name: 'OpenCode', vendor: 'OpenCode', description: 'Agente de código de código aberto no terminal.', category: 'principal',
    executable: 'opencode', baseArgs: [], os: ALL_OS, docsUrl: 'https://opencode.ai',
    install: [{ label: 'npm (oficial)', command: 'npm install -g opencode-ai' }],
    loginArgs: null, statusArgs: null, verified: false,
    modes: { own, ask: null, auto: null, full: null },
  },
  {
    id: 'antigravity', name: 'Antigravity', vendor: 'Google', description: 'Agente do Google Antigravity no terminal (comando agy).', category: 'principal',
    executable: 'agy', baseArgs: [], os: ['macos', 'linux'], docsUrl: 'https://antigravity.google',
    install: [{ label: 'Documentação oficial', command: null }],
    loginArgs: null, statusArgs: null, verified: true,
    modes: { own, ask: { args: [] }, auto: { args: ['--mode', 'accept-edits'] }, full: { args: ['--dangerously-skip-permissions'] } },
  },
  {
    id: 'grok', name: 'Grok CLI', vendor: 'xAI', description: 'Agente do Grok (xAI) no terminal.', category: 'principal',
    executable: 'grok', baseArgs: [], os: ALL_OS, docsUrl: 'https://www.npmjs.com/package/@xai-official/grok',
    install: [{ label: 'npm (pacote da xAI)', command: 'npm install -g @xai-official/grok' }],
    loginArgs: ['login'], statusArgs: null, verified: false, modes: { own, ask: null, auto: null, full: null },
  },
  {
    id: 'cline', name: 'Cline CLI', vendor: 'Cline', description: 'Agente de código da Cline. Requer Node.js 20+ e oferece autenticação interativa.', category: 'principal',
    executable: 'cline', baseArgs: [], os: ALL_OS, docsUrl: 'https://github.com/cline/cline/tree/main/apps/cli',
    install: [{ label: 'npm (oficial)', command: 'npm install -g cline' }],
    loginArgs: ['auth'], statusArgs: null, verified: false, modes: { own, ask: null, auto: null, full: null },
  },
  {
    id: 'mistral-vibe', name: 'Mistral Vibe', vendor: 'Mistral AI', description: 'Agente de terminal da Mistral. Requer uv; login pelo navegador ou chave configurada no próprio CLI.', category: 'principal',
    executable: 'vibe', baseArgs: [], os: ALL_OS, docsUrl: 'https://docs.mistral.ai/getting-started/quickstarts/vibe-code/install-cli',
    install: [{ label: 'uv (oficial)', command: 'uv tool install --python 3.14 mistral-vibe' }],
    loginArgs: ['--setup'], statusArgs: null, verified: false, modes: { own, ask: null, auto: null, full: null },
  },
  {
    id: 'qwen-code', name: 'Qwen Code', vendor: 'Alibaba', description: 'Agente de código do Qwen (Alibaba) no terminal.', category: 'principal',
    executable: 'qwen', baseArgs: [], os: ALL_OS, docsUrl: 'https://github.com/QwenLM/qwen-code',
    install: [{ label: 'npm (oficial)', command: 'npm install -g @qwen-code/qwen-code' }],
    loginArgs: null, statusArgs: null, verified: false, modes: { own, ask: null, auto: null, full: null },
  },
  {
    id: 'trae-agent', name: 'Trae Agent', vendor: 'ByteDance', description: 'Agente de engenharia de software da ByteDance (código aberto).', category: 'principal',
    executable: 'trae-cli', baseArgs: ['interactive'], os: ALL_OS, docsUrl: 'https://github.com/bytedance/trae-agent',
    install: [{ label: 'Instalação a partir do repositório oficial', command: null, note: 'Exige clonar o repositório e usar uv; siga o README.' }],
    loginArgs: null, statusArgs: null, verified: false, modes: { own, ask: null, auto: null, full: null },
  },
  ...([
    ['aider', 'Aider', 'Aider', 'aider', 'https://aider.chat', 'Programação em par no terminal, com commits automáticos.', 'Homebrew', 'brew install aider'],
    ['goose', 'Goose', 'Block', 'goose', 'https://block.github.io/goose', 'Agente aberto e extensível da Block.', 'Homebrew', 'brew install block-goose-cli'],
    ['amp', 'Amp', 'Sourcegraph', 'amp', 'https://ampcode.com', 'Agente de código do Amp.', 'npm (oficial)', 'npm install -g @ampcode/cli'],
    ['droid', 'Droid', 'Factory', 'droid', 'https://factory.ai', 'Agente de desenvolvimento da Factory.', 'npm (oficial)', 'npm install -g droid'],
  ] as const).map(([id, name, vendor, executable, docsUrl, description, label, command]): AgentDefinition => ({
    id, name, vendor, description, category: 'secundario',
    executable, baseArgs: [], os: ALL_OS, docsUrl, install: [{ label, command }],
    loginArgs: null, statusArgs: null, verified: false, modes: { own, ask: null, auto: null, full: null },
  })),
];

export const AGENT_CATALOG: readonly AgentDefinition[] = DEFINITIONS.filter((agent) => !REMOVED_AGENTS.includes(agent.id));

/** Agentes cujo login abre dentro da IDE (mesma lista fechada de `login_spec` no backend). */
export const INTEGRATED_LOGIN: readonly string[] = ['claude', 'codex', 'copilot', 'cursor-agent', 'kiro-cli', 'grok', 'cline', 'mistral-vibe'];

/** Agentes que a tela de Chat sabe conversar (protocolo estruturado); os demais só abrem no Terminal. */
export const CHAT_AGENTS: readonly string[] = ['codex', 'claude'];
export const supportsChat = (id: string) => CHAT_AGENTS.includes(id);

export const agentDefinition = (id: string): AgentDefinition | null => AGENT_CATALOG.find((agent) => agent.id === id) ?? null;

/** Agentes CLI sem protocolo de chat nativo validado pela Cactos. */
export const TERMINAL_ONLY_AGENT_IDS: readonly string[] = ['cline', 'mistral-vibe'];

export const modeSupported = (agent: AgentDefinition, mode: PermissionMode): boolean => agent.modes[mode] !== null;

/** Agentes principais do catálogo (os "secundários" só aparecem quando já estão instalados). */
export const MAIN_AGENTS = AGENT_CATALOG.filter((agent) => agent.category === 'principal');
export const isMainAgent = (id: string) => MAIN_AGENTS.some((agent) => agent.id === id);

/** Dados de um agente personalizado (guardado nas configurações do host). */
export type CustomAgentLike = { id: string; name: string; executable: string; path?: string; args: string; checkArgs?: string };

/** Definição para um agente personalizado: só "Configurações próprias" (nenhum argumento de permissão é presumido). */
export function customAgentDefinition(custom: CustomAgentLike, parseArgs: (text: string) => string[]): AgentDefinition {
  return {
    id: custom.id, name: custom.name, vendor: 'Personalizado', description: 'Agente personalizado.', category: 'personalizado',
    executable: custom.path || custom.executable, baseArgs: parseArgs(custom.args), os: ALL_OS, docsUrl: '', install: [],
    loginArgs: null, statusArgs: null, verified: false, modes: { own, ask: null, auto: null, full: null },
  };
}
