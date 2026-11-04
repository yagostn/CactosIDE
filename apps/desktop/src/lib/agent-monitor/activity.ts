import type { AgentSessionRecord } from '@cactos-ide/shared-types';
import { agentStatusKind } from '../workspace-options';
import { samePath } from '../agent-meta';
import type { MonitorSignal, OperationalState, ProcessScan, ScanMatch } from './contract';

export type ActivityInput = {
  installed: boolean;
  /** Contagem já consolidada pelo monitor de sessões da IDE (pode incluir sessões fora da lista). */
  runningSessions: number;
  sessions: Pick<AgentSessionRecord, 'status' | 'projectPath'>[];
  projectPath: string | null;
  externalEnabled: boolean;
  /** ssh: o processo local não representa o host remoto. */
  remote: boolean;
  scan: ProcessScan | null;
  match: ScanMatch | null;
};

export type ActivityView = {
  state: OperationalState;
  label: string;
  detail: string;
  /** Ponto animado apenas enquanto há execução confirmada. */
  pulse: boolean;
};

const EMPTY_MATCH: ScanMatch = { executable: '', external: 0, integrated: 0, owned: 0, paused: 0 };

export function classifyAgentEvent(eventType: string): MonitorSignal | null {
  const kind = eventType.trim().toLowerCase();
  if (!kind) return null;
  if (kind.includes('usage') || kind === 'token_count' || kind.includes('rate_limit')) return 'AgentUsageUpdated';
  if (kind.includes('approval') || kind.includes('permission_request') || kind.includes('awaiting')) return 'AgentWaitingApproval';
  if (kind === 'result' || kind.includes('completed') || kind.includes('task_complete')) return 'AgentTaskCompleted';
  if (kind.includes('error') || kind.includes('fail')) return 'AgentError';
  if (kind.includes('idle')) return 'AgentIdle';
  if (kind.includes('disconnect')) return 'AgentDisconnected';
  if (kind.includes('start') || kind === 'session') return 'AgentStarted';
  if (kind === 'exit' || kind.includes('stopped') || kind.includes('cancel')) return 'AgentStopped';
  return null;
}

export function sessionWorkspace(projectPath: string, current: string | null): 'current' | 'other' | 'any' {
  if (!current) return 'any';
  return samePath(projectPath, current) ? 'current' : 'other';
}

function internalSummary(input: ActivityInput): { runningHere: number; runningElsewhere: number; waiting: number; paused: number; error: number } {
  let runningHere = 0;
  let runningElsewhere = 0;
  let waiting = 0;
  let paused = 0;
  let error = 0;
  for (const session of input.sessions) {
    const where = sessionWorkspace(session.projectPath, input.projectPath);
    if (session.status === 'paused') {
      paused += 1;
      continue;
    }
    const kind = agentStatusKind(session.status);
    if (kind === 'running') {
      if (where === 'other') runningElsewhere += 1;
      else runningHere += 1;
    } else if (kind === 'waiting') waiting += 1;
    else if (kind === 'error') error += 1;
  }
  if (runningHere + runningElsewhere === 0 && input.runningSessions > 0) runningHere = input.runningSessions;
  return { runningHere, runningElsewhere, waiting, paused, error };
}

/**
 * Não declara o agente parado quando a observação externa não existe.
 * "Disponível" só aparece depois de uma varredura concluída sem processos, ou quando a IDE confirma que não há sessão.
 */
export function deriveActivity(input: ActivityInput): ActivityView {
  if (!input.installed) {
    return { state: 'disconnected', label: 'Desconectado', detail: 'Executável não encontrado neste ambiente.', pulse: false };
  }
  const internal = internalSummary(input);
  const match = input.match ?? EMPTY_MATCH;
  const externalRunning = input.externalEnabled && !input.remote ? match.external : 0;
  const integrated = input.externalEnabled && !input.remote ? match.integrated + match.owned : 0;
  const pausedExternal = input.externalEnabled && !input.remote ? match.paused : 0;

  if (internal.runningHere > 0 || integrated > 0) {
    const where = integrated > 0 && internal.runningHere === 0 ? 'Terminal integrado' : internal.runningElsewhere > 0 ? 'Cactos IDE · neste e em outro workspace' : 'Cactos IDE';
    return { state: 'running', label: 'Em execução', detail: where, pulse: true };
  }
  if (internal.runningElsewhere > 0 && externalRunning === 0) {
    return { state: 'running', label: 'Em execução', detail: 'Outro workspace', pulse: true };
  }
  if (externalRunning > 0) {
    return { state: 'running', label: 'Em execução', detail: 'Terminal externo', pulse: true };
  }
  if (internal.waiting > 0) {
    return { state: 'waiting', label: 'Aguardando interação', detail: 'Uma sessão da Cactos espera aprovação.', pulse: false };
  }
  if (internal.paused > 0 || pausedExternal > 0) {
    return { state: 'paused', label: 'Pausado', detail: pausedExternal > 0 ? 'Processo local suspenso.' : 'Sessão pausada na Cactos.', pulse: false };
  }
  if (internal.error > 0) {
    return { state: 'error', label: 'Erro', detail: 'A última sessão observada terminou com erro.', pulse: false };
  }
  if (input.remote) {
    return { state: 'unknown', label: 'Atividade desconhecida', detail: 'O host é remoto. A Cactos só confirma sessões que ela mesma iniciou.', pulse: false };
  }
  if (!input.externalEnabled) {
    return { state: 'unknown', label: 'Atividade desconhecida', detail: 'Monitoramento externo desativado para este agente.', pulse: false };
  }
  if (!input.scan) {
    return { state: 'unknown', label: 'Atividade desconhecida', detail: 'Ainda não houve uma leitura de processos.', pulse: false };
  }
  if (!input.scan.available) {
    return { state: 'unknown', label: 'Atividade desconhecida', detail: input.scan.reason ?? 'Não foi possível listar processos locais.', pulse: false };
  }
  return { state: 'available', label: 'Disponível', detail: 'Nenhuma sessão da Cactos e nenhum processo local com este executável.', pulse: false };
}

export function nextScanDelay(failureStreak: number, baseMs: number): number {
  const steps = Math.min(4, Math.max(0, failureStreak));
  return Math.min(120_000, baseMs * 2 ** steps);
}

export function windowTitle(label: string): string {
  if (label === '5h') return 'Janela de 5 horas';
  if (label === 'sem' || label === '7d') return 'Janela semanal';
  return `Janela ${label}`;
}

/** "3h 49min". Não altera o formato curto da barra de status. */
export function formatRenewal(resetsAt: string, now = Date.now()): string | null {
  const target = Date.parse(resetsAt);
  if (!Number.isFinite(target)) return null;
  const minutes = Math.max(0, Math.round((target - now) / 60_000));
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 ? `${hours}h ${minutes % 60}min` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

export function scanBasename(executable: string): string | null {
  const base = executable.split(/[/\\]/).pop()?.replace(/\.(exe|cmd|bat)$/i, '') ?? '';
  return /^[A-Za-z0-9._+-]{1,64}$/.test(base) ? base.toLowerCase() : null;
}
