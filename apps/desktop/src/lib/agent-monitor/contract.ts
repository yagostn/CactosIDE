/** Contrato versionado do monitor. Campos novos entram sem mudar o número enquanto forem opcionais. */
export const AGENT_MONITOR_CONTRACT = 1 as const;

export type OperationalState = 'running' | 'available' | 'waiting' | 'paused' | 'disconnected' | 'error' | 'unknown';

export type MonitorSignal =
  | 'AgentStarted'
  | 'AgentStopped'
  | 'AgentIdle'
  | 'AgentWaitingApproval'
  | 'AgentTaskCompleted'
  | 'AgentError'
  | 'AgentUsageUpdated'
  | 'AgentDisconnected';

export type UsageScope = 'conta' | 'sessao-local' | 'desconhecido';

export type CapabilityLevel = 'suportado' | 'parcial' | 'indisponivel';

export type AgentCapabilities = {
  contract: typeof AGENT_MONITOR_CONTRACT;
  detect: CapabilityLevel;
  auth: CapabilityLevel;
  usage: CapabilityLevel;
  limits: CapabilityLevel;
  internalActivity: CapabilityLevel;
  externalActivity: CapabilityLevel;
  sessions: CapabilityLevel;
  /** O que a Cactos realmente consegue observar neste adaptador. */
  note: string;
};

export type ScanMatch = { executable: string; external: number; integrated: number; owned: number; paused: number };

export type ProcessScan = {
  available: boolean;
  reason: string | null;
  observedAt: number;
  method: string;
  matches: ScanMatch[];
};

export const EMPTY_SCAN: ProcessScan = { available: false, reason: null, observedAt: 0, method: 'pending', matches: [] };
