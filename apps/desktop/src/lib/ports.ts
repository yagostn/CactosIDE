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
