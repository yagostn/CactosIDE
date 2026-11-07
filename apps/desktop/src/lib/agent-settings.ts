import { useSyncExternalStore } from 'react';
import { AGENT_CATALOG, PERMISSION_MODES, agentDefinition, customAgentDefinition, modeSupported, type AgentDefinition, type PermissionMode } from './agent-catalog';
import { DEFAULT_ICON, isValidIcon, type CustomIcon } from './custom-agent-icons';
import { readJson, writeJson } from './safe-storage';

export const AGENT_SETTINGS_KEY = 'cactos-ide.agent-settings.v1';
const EVENT = 'cactos-agent-settings';

export type IndividualMode = PermissionMode | 'global';
/** Agente CLI cadastrado pelo usuário. Vive nas configurações de UM host (não é sincronizado entre dispositivos). */
export type CustomAgent = {
  id: string;
  name: string;
  /** Comando (nome no PATH) ou caminho absoluto. */
  executable: string;
  /** Caminho detectado/escolhido; vence `executable` na hora de iniciar. */
  path?: string;
  /** Argumentos de inicialização (tokens simples). */
  args: string;
  /** Argumento opcional usado só em "Testar conexão" (ex.: --version). */
  checkArgs?: string;
  icon: CustomIcon;
};
export const CUSTOM_ID = /^custom-[a-z0-9]{4,16}$/;
export const newCustomId = () => `custom-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;

export type AgentOverride = { enabled?: boolean; mode?: IndividualMode; executable?: string; extraArgs?: string };
export type HostAgentSettings = {
  /** 'auto' ou o id de um agente instalado e habilitado. */
  defaultAgent: string;
  /** Modo aplicado aos agentes sem configuração individual. */
  globalMode: PermissionMode;
  /** Prioridade do modo automático (ids do catálogo). */
  autoOrder: string[];
  agents: Record<string, AgentOverride>;
  /** Agentes personalizados deste host. */
  custom: CustomAgent[];
};
export type AgentSettings = { version: 1; hosts: Record<string, HostAgentSettings> };

export const DEFAULT_AUTO_ORDER = ['claude', 'codex', 'gemini', 'copilot', 'cursor-agent', 'kiro-cli', 'opencode', 'antigravity'];
export const defaultHostSettings = (): HostAgentSettings => ({ defaultAgent: 'auto', globalMode: 'own', autoOrder: [...DEFAULT_AUTO_ORDER], agents: {}, custom: [] });

const isMode = (value: unknown): value is PermissionMode => PERMISSION_MODES.includes(value as PermissionMode);
const knownAgent = (id: string) => AGENT_CATALOG.some((agent) => agent.id === id);

/** Só tokens simples: letras, números e . _ : = / @ + , - (nada que o shell interprete). */
const SAFE_TOKEN = /^[A-Za-z0-9._:=/@+,-]+$/;
export function parseExtraArgs(text: string): { args: string[]; invalid: string[] } {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const invalid = tokens.filter((token) => !SAFE_TOKEN.test(token));
  return { args: invalid.length ? [] : tokens, invalid };
}
/** Executável personalizado: caminho sem caracteres de controle nem quebras. */
export const validExecutable = (value: string): boolean => value.length > 0 && value.length <= 1024 && ![...value].some((c) => (c.codePointAt(0) ?? 0) < 0x20 || c === '\x7f');

const printable = (text: string) => ![...text].some((c) => (c.codePointAt(0) ?? 0) < 0x20 || c === '\x7f');

function sanitizeCustom(raw: unknown): CustomAgent[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: CustomAgent[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const item = entry as Record<string, unknown>;
    const id = item.id, name = item.name, executable = item.executable;
    if (typeof id !== 'string' || !CUSTOM_ID.test(id) || seen.has(id)) continue;
    if (typeof name !== 'string' || !name.trim() || name.length > 60 || !printable(name)) continue;
    if (typeof executable !== 'string' || !validExecutable(executable.trim())) continue;
    const args = typeof item.args === 'string' && parseExtraArgs(item.args).invalid.length === 0 ? item.args.trim() : '';
    const checkArgs = typeof item.checkArgs === 'string' && item.checkArgs.trim() && parseExtraArgs(item.checkArgs).invalid.length === 0 ? item.checkArgs.trim() : undefined;
    const path = typeof item.path === 'string' && validExecutable(item.path) ? item.path : undefined;
    seen.add(id);
    result.push({ id, name: name.trim(), executable: executable.trim(), path, args, checkArgs, icon: isValidIcon(item.icon) ? item.icon : DEFAULT_ICON });
  }
  return result;
}

function sanitizeHost(raw: unknown): HostAgentSettings {
  const base = defaultHostSettings();
  if (typeof raw !== 'object' || raw === null) return base;
  const value = raw as Record<string, unknown>;
  const custom = sanitizeCustom(value.custom);
  const known = (id: string) => knownAgent(id) || custom.some((agent) => agent.id === id);
  const agents: Record<string, AgentOverride> = {};
  if (typeof value.agents === 'object' && value.agents !== null) {
    for (const [id, entry] of Object.entries(value.agents as Record<string, unknown>)) {
      if (!known(id) || typeof entry !== 'object' || entry === null) continue;
      const item = entry as Record<string, unknown>;
      const override: AgentOverride = {};
      if (typeof item.enabled === 'boolean') override.enabled = item.enabled;
      if (item.mode === 'global' || isMode(item.mode)) override.mode = item.mode as IndividualMode;
      if (typeof item.executable === 'string' && validExecutable(item.executable)) override.executable = item.executable;
      if (typeof item.extraArgs === 'string' && parseExtraArgs(item.extraArgs).invalid.length === 0) override.extraArgs = item.extraArgs;
      agents[id] = override;
    }
  }
  const order = Array.isArray(value.autoOrder) ? (value.autoOrder as unknown[]).filter((id): id is string => typeof id === 'string' && knownAgent(id)) : [];
  return {
    defaultAgent: typeof value.defaultAgent === 'string' && (value.defaultAgent === 'auto' || known(value.defaultAgent)) ? value.defaultAgent : 'auto',
    globalMode: isMode(value.globalMode) ? value.globalMode : 'own',
    autoOrder: [...new Set([...order, ...DEFAULT_AUTO_ORDER])],
    agents,
    custom,
  };
}

/** Lê com validação; versões/entradas inválidas caem nos padrões (configurações antigas nunca quebram a tela). */
export function readAgentSettings(): AgentSettings {
  const raw = readJson<{ hosts?: Record<string, unknown> }>(AGENT_SETTINGS_KEY, {}, (value): value is { hosts?: Record<string, unknown> } => typeof value === 'object' && value !== null);
  const hosts: Record<string, HostAgentSettings> = {};
  for (const [id, host] of Object.entries(raw.hosts ?? {})) hosts[id] = sanitizeHost(host);
  return { version: 1, hosts };
}
export const hostSettings = (settings: AgentSettings, hostId: string): HostAgentSettings => settings.hosts[hostId] ?? defaultHostSettings();

export function writeAgentSettings(settings: AgentSettings): void {
  writeJson(AGENT_SETTINGS_KEY, settings);
  window.dispatchEvent(new Event(EVENT));
}

/** Atualiza um host sem tocar nos demais (configurações de um host nunca vazam para outro). */
export function updateHost(settings: AgentSettings, hostId: string, change: (host: HostAgentSettings) => HostAgentSettings): AgentSettings {
  return { ...settings, hosts: { ...settings.hosts, [hostId]: change(hostSettings(settings, hostId)) } };
}
export const updateAgent = (host: HostAgentSettings, id: string, patch: AgentOverride): HostAgentSettings => ({ ...host, agents: { ...host.agents, [id]: { ...host.agents[id], ...patch } } });

/** Descoberta não concede uso automaticamente: o usuário precisa ativar o agente. */
export const isEnabled = (host: HostAgentSettings, id: string): boolean => host.agents[id]?.enabled === true;

export type EffectiveMode = {
  /** Modo escolhido (individual ou global). */
  chosen: PermissionMode;
  source: 'individual' | 'global';
  /** Modo realmente aplicado: se a CLI não suporta o escolhido, volta para "Configurações próprias" (nunca para um modo mais amplo). */
  applied: PermissionMode;
  downgraded: boolean;
};
export function effectiveMode(host: HostAgentSettings, agent: AgentDefinition): EffectiveMode {
  const individual = host.agents[agent.id]?.mode;
  const source = individual && individual !== 'global' ? 'individual' : 'global';
  const chosen = individual && individual !== 'global' ? individual : host.globalMode;
  const downgraded = !modeSupported(agent, chosen);
  return { chosen, source, applied: downgraded ? 'own' : chosen, downgraded };
}

/** Definição de um agente do catálogo OU personalizado deste host. */
export function resolveDefinition(host: HostAgentSettings, id: string): AgentDefinition | null {
  const custom = host.custom.find((agent) => agent.id === id);
  return custom ? customAgentDefinition(custom, (text) => parseExtraArgs(text).args) : agentDefinition(id);
}

/** Agente do modo automático: primeiro da prioridade (catálogo, depois personalizados) instalado e habilitado. Nunca inicia nada. */
export function resolveDefaultAgent(host: HostAgentSettings, installed: ReadonlySet<string>): string | null {
  const usable = (id: string) => installed.has(id) && isEnabled(host, id);
  if (host.defaultAgent !== 'auto') return usable(host.defaultAgent) ? host.defaultAgent : null;
  return [...host.autoOrder, ...host.custom.map((agent) => agent.id)].find(usable) ?? null;
}

export const addCustomAgent = (host: HostAgentSettings, agent: CustomAgent): HostAgentSettings => ({ ...host, custom: [...host.custom.filter((item) => item.id !== agent.id), agent] });
export const updateCustomAgent = (host: HostAgentSettings, agent: CustomAgent): HostAgentSettings => ({ ...host, custom: host.custom.map((item) => (item.id === agent.id ? agent : item)) });
/** Remove só o cadastro (e a configuração dele); nada do agente instalado é tocado. */
export function removeCustomAgent(host: HostAgentSettings, id: string): HostAgentSettings {
  const agents = { ...host.agents };
  delete agents[id];
  return { ...host, custom: host.custom.filter((agent) => agent.id !== id), agents, defaultAgent: host.defaultAgent === id ? 'auto' : host.defaultAgent };
}

const subscribe = (callback: () => void) => {
  window.addEventListener(EVENT, callback);
  window.addEventListener('storage', callback);
  return () => { window.removeEventListener(EVENT, callback); window.removeEventListener('storage', callback); };
};
const snapshot = () => localStorage.getItem(AGENT_SETTINGS_KEY) ?? '';

/** Configurações reativas (muda no Configurações → reflete no menu "+" e no Canvas sem recarregar). */
export function useAgentSettings(): AgentSettings {
  useSyncExternalStore(subscribe, snapshot);
  return readAgentSettings();
}

export { agentDefinition };
