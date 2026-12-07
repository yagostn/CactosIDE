import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './runtime';
import { readJson, writeJson } from './safe-storage';

export type Checkpoint = {
  id: string;
  label: string;
  reason: string;
  createdAt: string;
  agentId: string | null;
  taskId: string | null;
  commit: string;
  baseCommit: string | null;
  /** Arquivos grandes demais que ficaram fora do snapshot. */
  excluded: string[];
  auto: boolean;
};
export type CheckpointResult = { checkpoint: Checkpoint; deduplicated: boolean };
export type ChangeStatus = 'modified' | 'added' | 'deleted';
export type Change = { path: string; status: ChangeStatus };
export type RestoreReport = { preCheckpointId: string; restored: number; removed: number; keptNew: number };

const unavailable = () => new Error('Checkpoints exigem a janela desktop do Cactos IDE.');
const call = <T>(command: string, args?: Record<string, unknown>): Promise<T> => (isTauriRuntime ? invoke<T>(command, args) : Promise.reject(unavailable()));

export const checkpointList = (projectPath: string) => call<Checkpoint[]>('checkpoint_list', { projectPath });
export const checkpointCreate = (projectPath: string, label: string, reason: string, options: { agentId?: string | null; taskId?: string | null; auto?: boolean } = {}) =>
  call<CheckpointResult>('checkpoint_create', { projectPath, label, reason, agentId: options.agentId ?? null, taskId: options.taskId ?? null, auto: options.auto ?? false });
export const checkpointChanges = (projectPath: string, id: string) => call<Change[]>('checkpoint_changes', { projectPath, id });
export const checkpointOriginal = (projectPath: string, id: string, path: string) => call<string | null>('checkpoint_original', { projectPath, id, path });
export const checkpointFileDiff = (projectPath: string, id: string, path: string) => call<string>('checkpoint_file_diff', { projectPath, id, path });
export const checkpointRestore = (projectPath: string, id: string, paths: string[] | null, removeNew: boolean) => call<RestoreReport>('checkpoint_restore', { projectPath, id, paths, removeNew });
export const checkpointDelete = (projectPath: string, id: string) => call<void>('checkpoint_delete', { projectPath, id });
/**
 * Para o histórico: o checkpoint automático é criado instantes ANTES de a mensagem ser gravada. Fora dessa janela não há
 * como provar que ele pertence à mensagem, então não se oferece restauração (nunca se cai num checkpoint antigo).
 */
export function checkpointForMessage(checkpoints: Checkpoint[], at: number): Checkpoint | null {
  const age = (item: Checkpoint) => at - Date.parse(item.createdAt);
  return checkpoints.filter((item) => item.auto && age(item) >= 0 && age(item) <= 12_000).sort((a, b) => age(a) - age(b))[0] ?? null;
}
export const checkpointPrune = (projectPath: string, keep: number) => call<number>('checkpoint_prune', { projectPath, keep });
export const gitMergeConflicts = (projectPath: string, ours: string, theirs: string) => call<string[]>('git_merge_conflicts', { projectPath, ours, theirs });

// ───────────── configuração ─────────────

export const CHECKPOINT_SETTINGS_KEY = 'cactos-ide.checkpoints.v1';
export type CheckpointSettings = { /** Cria um checkpoint antes de sessões de agente que podem escrever no projeto. */ auto: boolean; /** Quantos manter ao podar. */ keep: number };
export const DEFAULT_CHECKPOINT_SETTINGS: CheckpointSettings = { auto: true, keep: 30 };

export function readCheckpointSettings(): CheckpointSettings {
  const raw = readJson<unknown>(CHECKPOINT_SETTINGS_KEY, null);
  const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const keep = typeof value.keep === 'number' && Number.isFinite(value.keep) ? Math.min(500, Math.max(1, Math.round(value.keep))) : DEFAULT_CHECKPOINT_SETTINGS.keep;
  return { auto: typeof value.auto === 'boolean' ? value.auto : DEFAULT_CHECKPOINT_SETTINGS.auto, keep };
}
export const writeCheckpointSettings = (settings: CheckpointSettings) =>
  writeJson(CHECKPOINT_SETTINGS_KEY, { auto: settings.auto, keep: Math.min(500, Math.max(1, Math.round(settings.keep))) });

export type AutoCheckpoint = { created: boolean; checkpoint: Checkpoint | null; warning: string | null };

const AUTO_TIMEOUT_MS = 10_000;

/**
 * Checkpoint automático ANTES de um agente poder alterar arquivos. Nunca impede o agente de iniciar: sem Git, projeto
 * remoto, tempo esgotado ou erro viram um aviso. Desligável em Configurações.
 */
export async function autoCheckpoint(projectPath: string | null, agentLabel: string, agentId: string | null, taskId: string | null = null): Promise<AutoCheckpoint> {
  const settings = readCheckpointSettings();
  if (!settings.auto || !projectPath || !isTauriRuntime) return { created: false, checkpoint: null, warning: null };
  if (projectPath.startsWith('ssh://')) return { created: false, checkpoint: null, warning: null };
  try {
    const result = await Promise.race([
      checkpointCreate(projectPath, `Antes de ${agentLabel}`, 'antes de uma sessão de agente', { agentId, taskId, auto: true }),
      new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('tempo esgotado')), AUTO_TIMEOUT_MS)),
    ]);
    void checkpointPrune(projectPath, settings.keep).catch(() => undefined);
    return { created: !result.deduplicated, checkpoint: result.checkpoint, warning: null };
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : String(caught);
    // Projeto sem Git é um caso normal, não um erro a mostrar a cada sessão.
    if (/git init|raiz do reposit/i.test(message)) return { created: false, checkpoint: null, warning: null };
    return { created: false, checkpoint: null, warning: `Não foi possível criar o checkpoint automático: ${message}` };
  }
}

/** Frase curta para avisar o usuário do que o checkpoint automático fez (ou null quando não há nada a dizer). */
export function autoCheckpointNotice(result: AutoCheckpoint): string | null {
  if (result.warning) return result.warning;
  if (result.created && result.checkpoint) return `Checkpoint criado antes da sessão: “${result.checkpoint.label}”. Restaure pelo painel Checkpoints, se precisar.`;
  return null;
}

export const changeLabel: Record<ChangeStatus, string> = { modified: 'Modificado', added: 'Criado depois', deleted: 'Removido' };
