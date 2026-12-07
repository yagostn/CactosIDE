import type { ListeningPort } from './workspace-tools';

const LOOPBACK_OR_WILDCARD = new Set(['127.0.0.1', '0.0.0.0', '::', '::1', 'localhost']);
/** Portas conhecidas de bancos, SSH, e-mail etc. onde um link http seria enganoso. */
const NON_HTTP_PORTS = new Set([21, 22, 23, 25, 53, 110, 143, 389, 445, 465, 587, 993, 995, 1433, 1521, 3306, 5432, 5672, 6379, 9042, 11211, 27017]);

export function isLikelyWebPort(entry: Pick<ListeningPort, 'address' | 'port'>): boolean {
  return LOOPBACK_OR_WILDCARD.has(entry.address) && !NON_HTTP_PORTS.has(entry.port);
}

export const portUrl = (port: number) => `http://localhost:${port}`;

export const bindLabel = (address: string): string =>
  address === '0.0.0.0' || address === '::' ? `${address} (todas as interfaces)` : address === '127.0.0.1' || address === '::1' ? `${address} (somente local)` : address;

export type PortGroup = { pid: number; processName: string; command: string; ports: ListeningPort[]; protectedReason: string | null };

/** Agrupa as portas por processo (um servidor costuma escutar em IPv4 e IPv6). */
export function groupByProcess(ports: ListeningPort[]): PortGroup[] {
  const groups = new Map<number, PortGroup>();
  for (const port of ports) {
    const group = groups.get(port.pid) ?? { pid: port.pid, processName: port.processName, command: port.command, ports: [], protectedReason: port.protectedReason };
    group.ports.push(port);
    groups.set(port.pid, group);
  }
  return [...groups.values()].sort((a, b) => Math.min(...a.ports.map((p) => p.port)) - Math.min(...b.ports.map((p) => p.port)));
}

/** Projeto/worktree cujo caminho contém o diretório de trabalho do processo. */
export function associateProject(cwd: string | null, roots: Array<{ id: string; name: string; path: string }>): { id: string; name: string } | null {
  if (!cwd) return null;
  const normalized = cwd.replace(/\/+$/, '');
  let best: { id: string; name: string; path: string } | null = null;
  for (const root of roots) {
    const path = root.path.replace(/\/+$/, '');
    if ((normalized === path || normalized.startsWith(`${path}/`)) && (!best || path.length > best.path.length)) best = root;
  }
  return best ? { id: best.id, name: best.name } : null;
}

const KINDS: Array<[RegExp, string]> = [
  [/\bssh\b.* -N\b/, 'Túnel SSH (encaminha a porta para outro computador)'],
  [/\bagy\b/i, 'Agente Antigravity'],
  [/\bvite\b/i, 'Servidor de desenvolvimento Vite'],
  [/\bnext\b/i, 'Servidor Next.js'],
  [/\b(nuxt|astro|remix)\b/i, 'Servidor de desenvolvimento web'],
  [/webpack|react-scripts/i, 'Servidor de desenvolvimento Webpack'],
  [/(manage\.py|django|uvicorn|gunicorn|flask)/i, 'Servidor Python'],
  [/\bpostgres/i, 'Banco de dados PostgreSQL'],
  [/\b(mysqld|mariadbd)\b/i, 'Banco de dados MySQL'],
  [/\bredis-server/i, 'Redis'],
  [/\bmongod\b/i, 'MongoDB'],
  [/docker|orbstack/i, 'Contêineres (Docker)'],
  [/\bclaude\b/i, 'Agente Claude Code'],
  [/\bcodex\b/i, 'Agente Codex'],
  [/\bollama\b/i, 'Modelos locais (Ollama)'],
];

/** O que é o processo, em linguagem comum, a partir do comando que o iniciou. */
export function describeProcess(group: Pick<PortGroup, 'command' | 'processName' | 'ports'>): string {
  const known = KINDS.find(([pattern]) => pattern.test(group.command));
  if (known) return known[1];
  const app = group.ports[0]?.launchedBy;
  if (app && group.command.includes(`${app}.app/`)) return `Aplicativo ${app}`;
  return /\bnode\b/i.test(group.processName) ? 'Programa Node.js' : 'Programa local';
}

/** Uso da porta agora; zero conexões não significa que o servidor possa ser encerrado sem efeito. */
export function portUsage(ports: ListeningPort[]): { inUse: boolean; text: string } {
  // IPv4 e IPv6 repetem a porta: conta cada porta uma vez.
  const byPort = new Map(ports.map((item) => [item.port, item]));
  const total = [...byPort.values()].reduce((sum, item) => sum + (item.connections ?? 0), 0);
  if (!total) return { inUse: false, text: 'Sem conexões agora' };
  const clients = [...new Set([...byPort.values()].flatMap((item) => item.clients ?? []))];
  return { inUse: true, text: `Em uso · ${total} ${total === 1 ? 'conexão' : 'conexões'}${clients.length ? ` de ${clients.slice(0, 3).join(', ')}` : ''}` };
}
