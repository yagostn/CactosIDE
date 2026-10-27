import type { Project } from '@cactos-ide/shared-types';
import { readJson, writeJson } from './safe-storage';

export const PROJECT_ORDER_KEY = 'cactos-ide.project-order.v1';
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

export const readProjectOrder = (): string[] => readJson<string[]>(PROJECT_ORDER_KEY, [], isStringArray);
export const writeProjectOrder = (ids: string[]): void => writeJson(PROJECT_ORDER_KEY, ids);

/** Projetos na ordem salva; os que não estão na lista (novos) vão para o fim, na ordem original. */
export function applyManualOrder(projects: Project[], saved: string[]): Project[] {
  const rank = new Map(saved.map((id, index) => [id, index]));
  return [...projects].sort((a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER));
}

/** Move `id` para a posição de `targetId` (antes ou depois). Ids desconhecidos não alteram nada. */
export function moveId(ids: string[], id: string, targetId: string, placement: 'before' | 'after'): string[] {
  if (id === targetId || !ids.includes(id) || !ids.includes(targetId)) return ids;
  const without = ids.filter((item) => item !== id);
  const index = without.indexOf(targetId) + (placement === 'after' ? 1 : 0);
  return [...without.slice(0, index), id, ...without.slice(index)];
}

/** Um passo para cima (-1) ou para baixo (+1); nos limites não muda. */
export function nudgeId(ids: string[], id: string, delta: -1 | 1): string[] {
  const index = ids.indexOf(id);
  const next = index + delta;
  if (index === -1 || next < 0 || next >= ids.length) return ids;
  const copy = [...ids];
  [copy[index], copy[next]] = [copy[next], copy[index]];
  return copy;
}
