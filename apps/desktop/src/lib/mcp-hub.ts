import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './runtime';

export type McpTransport = 'stdio' | 'http';
export type McpToolInfo = { name: string; description: string | null };
export type McpTestResult = {
  at: string;
  ok: boolean;
  message: string;
  serverName: string | null;
  serverVersion: string | null;
  protocolVersion: string | null;
  tools: McpToolInfo[];
  resources: number | null;
  prompts: number | null;
  log: string[];
};
export type McpServer = {
  id: string;
  name: string;
  transport: McpTransport;
  command: string | null;
  args: string[];
  env: Record<string, string>;
  url: string | null;
  headers: Record<string, string>;
  /** Nomes (env/cabeçalho) cujos valores estão no cofre do sistema; os valores nunca chegam à interface. */
  secretKeys: string[];
  scope: 'global' | 'project';
  projectPath: string | null;
  /** "local" ou "ssh:<id>". */
  environment: string;
  agents: string[];
  enabled: boolean;
  /** Permite entregar este MCP a sessões de agente somente leitura (padrão: não). */
  allowReadOnly: boolean;
  origin: string;
  lastTest: McpTestResult | null;
};
export type ClientEntryPreview = {
  client: 'claude' | 'codex';
  name: string;
  transport: string;
  scope: string;
  projectPath: string | null;
  command: string | null;
  url: string | null;
  envKeys: string[];
  headerKeys: string[];
  notes: string[];
  alreadyInHub: boolean;
};
export type ClientScan = { client: 'claude' | 'codex'; path: string; found: boolean; error: string | null; entries: ClientEntryPreview[] };
export type ImportSelection = { client: string; name: string; scope: string; projectPath: string | null };
export type SkippedItem = { name: string; reason: string };
export type ImportReport = { imported: string[]; skipped: SkippedItem[] };
export type SyncPreview = { client: string; path: string; exists: boolean; add: string[]; update: string[]; skipped: SkippedItem[]; writesSecrets: boolean };
export type SessionPlan = { agentId: string; supported: boolean; how: string; injected: string[]; skipped: SkippedItem[]; outOfScope: SkippedItem[] };
export type AgentSupport = { agentId: string; supported: boolean; how: string };
export type SessionRequest = { agentId: string; projectPath: string | null; sandbox: 'read-only' | 'workspace-write' | 'terminal'; delivery: 'process' | 'terminal' };
export type BackupInfo = { id: string; client: string; path: string; createdAt: string; existed: boolean };
export type SyncReport = { preview: SyncPreview; backup: BackupInfo };

const unavailable = () => new Error('O MCP Hub exige a janela desktop do Cactos IDE.');
const call = <T>(command: string, args?: Record<string, unknown>): Promise<T> => (isTauriRuntime ? invoke<T>(command, args) : Promise.reject(unavailable()));

export const mcpHubList = () => (isTauriRuntime ? call<McpServer[]>('mcp_hub_list') : Promise.resolve([] as McpServer[]));
export const mcpHubSave = (server: McpServer, secrets: Record<string, string>) => call<McpServer>('mcp_hub_save', { input: { server, secrets } });
export const mcpHubDelete = (id: string) => call<void>('mcp_hub_delete', { id });
export const mcpHubTest = (id: string) => call<McpTestResult>('mcp_hub_test', { id });
export const mcpHubScanClients = () => call<ClientScan[]>('mcp_hub_scan_clients');
export const mcpHubImport = (selections: ImportSelection[]) => call<ImportReport>('mcp_hub_import', { selections });
export const mcpHubSyncPreview = (client: string, ids: string[]) => call<SyncPreview>('mcp_hub_sync_preview', { client, ids });
export const mcpHubSyncApply = (client: string, ids: string[]) => call<SyncReport>('mcp_hub_sync_apply', { client, ids });
export const mcpHubSessionPreview = (request: SessionRequest) => call<SessionPlan>('mcp_hub_session_preview', { request });
export const mcpHubAgentSupport = () => (isTauriRuntime ? call<AgentSupport[]>('mcp_hub_agent_support') : Promise.resolve([] as AgentSupport[]));
export const mcpHubBackups = () => call<BackupInfo[]>('mcp_hub_backups');
export const mcpHubRestore = (backupId: string) => call<BackupInfo>('mcp_hub_restore', { backupId });

/** Clientes cujo arquivo de configuração o Cactos sabe ler/escrever (formatos reais, com backup). */
export const SYNC_CLIENTS = [
  { id: 'claude', agentId: 'claude', label: 'Claude Code', file: '~/.claude.json' },
  { id: 'codex', agentId: 'codex', label: 'Codex', file: '~/.codex/config.toml' },
] as const;
export const SYNC_AGENT_IDS: string[] = SYNC_CLIENTS.map((client) => client.agentId);

export type CatalogEntry = {
  id: string;
  name: string;
  description: string;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  /** Segredos/cabeçalhos que o usuário precisa informar. */
  requires: Array<{ key: string; label: string; hint: string; header?: boolean; optional?: boolean }>;
  /** Requisitos e limites honestos (ex.: OAuth não suportado pelo Hub). */
  notes: string[];
  /** Resumo curto do tipo de acesso exigido pelo catálogo. */
  accessLabel: string;
  docsUrl: string;
};

/** Sugestões: endereços/comandos públicos dos próprios projetos. Compatibilidade real só se confirma com "Testar". */
export const MCP_CATALOG: CatalogEntry[] = [
  { id: 'github', name: 'github', description: 'Repositórios, issues e pull requests do GitHub.', transport: 'http', url: 'https://api.githubcopilot.com/mcp/', requires: [{ key: 'Authorization', label: 'Token pessoal do GitHub', hint: 'Bearer github_pat_…', header: true }], notes: ['O Hub não abre o OAuth do GitHub. Use um PAT com apenas os repositórios e permissões necessários.'], accessLabel: 'PAT obrigatório', docsUrl: 'https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md' },
  { id: 'supabase', name: 'supabase', description: 'Projetos, banco de dados e funções do Supabase.', transport: 'http', url: 'https://mcp.supabase.com/mcp?read_only=true', requires: [{ key: 'Authorization', label: 'Token pessoal do Supabase', hint: 'Bearer sbp_…', header: true }], notes: ['O Hub não abre o OAuth do Supabase. Use um PAT restrito ao projeto e às permissões necessárias. O catálogo começa em modo somente leitura; edite a URL para liberar escrita ou adicionar project_ref.'], accessLabel: 'PAT obrigatório', docsUrl: 'https://supabase.com/docs/guides/ai-tools/mcp' },
  { id: 'figma', name: 'figma', description: 'Servidor local do Figma Desktop para contexto de design.', transport: 'http', url: 'http://127.0.0.1:3845/mcp', requires: [], notes: ['Não conecta uma conta pelo Hub. Abra o Figma Desktop, entre no Dev Mode e ative o servidor MCP local. A versão remota recomendada pelo Figma exige OAuth, ainda não conduzido pelo Hub.'], accessLabel: 'App local', docsUrl: 'https://help.figma.com/hc/en-us/articles/39888612464151' },
  { id: 'playwright', name: 'playwright', description: 'Automação e testes de navegador com Playwright.', transport: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'], requires: [], notes: ['Não exige conta. A primeira execução baixa o pacote automaticamente e requer Node.js 20 ou superior.'], accessLabel: 'Sem conta', docsUrl: 'https://github.com/microsoft/playwright-mcp' },
  { id: 'context7', name: 'context7', description: 'Documentação atualizada de bibliotecas para os agentes.', transport: 'stdio', command: 'npx', args: ['-y', '@upstash/context7-mcp'], requires: [{ key: 'CONTEXT7_API_KEY', label: 'Chave da API do Context7', hint: 'ctx7… (opcional)', optional: true }], notes: ['Funciona sem conta com limites menores. Uma chave opcional aumenta os limites e libera recursos privados. Requer Node.js instalado.'], accessLabel: 'Chave opcional', docsUrl: 'https://github.com/upstash/context7' },
];

/** Logo do servidor: só marcas com ícone licenciado em /logos; os demais usam o ícone genérico do MCP. */
export function mcpLogo(name: string): { src: string; known: boolean } {
  const key = name.toLowerCase();
  for (const brand of ['github', 'figma', 'supabase']) if (key.includes(brand)) return { src: `/logos/mcp-${brand}.svg`, known: true };
  return { src: '/logos/mcp-generic.svg', known: false };
}

export const emptyServer = (partial: Partial<McpServer> = {}): McpServer => ({
  id: '', name: '', transport: 'stdio', command: '', args: [], env: {}, url: null, headers: {}, secretKeys: [], scope: 'global', projectPath: null,
  environment: 'local', agents: [], enabled: true, allowReadOnly: false, origin: 'manual', lastTest: null, ...partial,
});

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER = /^[A-Za-z0-9-]+$/;

/** Espelha a validação do backend para dar erro imediato no formulário (o backend continua sendo a autoridade). */
export function validateMcpForm(input: { name: string; transport: McpTransport; command: string; url: string; keys: string[] }): string[] {
  const problems: string[] = [];
  if (!NAME.test(input.name)) problems.push('Nome: 1–48 caracteres (letras, números, _ ou -), começando por letra ou número.');
  if (input.transport === 'stdio') {
    const command = input.command.trim();
    if (!command) problems.push('Informe o comando (só o executável; os argumentos vão no campo ao lado).');
    else if (/[;|&$`<>\n\r]/.test(command)) problems.push('O comando não pode ter caracteres de shell (; | & $ ` < >).');
  } else {
    const url = input.url.trim();
    if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(url)) problems.push('A URL deve começar com https:// (http:// só para localhost).');
    else if (/\s/.test(url) || /^https?:\/\/[^/]*@/.test(url)) problems.push('A URL não pode ter espaços nem credenciais embutidas.');
  }
  const seen = new Set<string>();
  for (const key of input.keys) {
    if (!key) continue;
    if (!(input.transport === 'stdio' ? ENV_KEY : HEADER).test(key)) problems.push(`Nome inválido: ${key}`);
    if (seen.has(key)) problems.push(`Nome repetido: ${key}`);
    seen.add(key);
  }
  return problems;
}

export const originLabel = (origin: string) =>
  origin === 'manual' ? 'Manual' : origin.startsWith('catalog:') ? 'Catálogo' : origin === 'import:claude' ? 'Importado do Claude' : origin === 'import:codex' ? 'Importado do Codex' : origin;
export const environmentLabel = (environment: string, hosts: Array<{ id: string; name: string }>) =>
  environment === 'local' ? 'Local' : `SSH · ${hosts.find((host) => `ssh:${host.id}` === environment)?.name ?? environment.slice(4)}`;
