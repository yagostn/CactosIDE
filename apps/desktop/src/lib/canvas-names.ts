export const MAX_CANVAS_NAME = 60;

/** Menor "Canvas N" ainda livre (não reaproveita o número de um canvas que continua existindo). */
export function nextCanvasName(existing: Array<{ name: string }>): string {
  const used = new Set(existing.map((item) => item.name.trim().toLowerCase()));
  for (let index = 1; index <= existing.length + 1; index += 1) {
    const candidate = `Canvas ${index}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return `Canvas ${existing.length + 1}`;
}

/** Mesmas regras do backend (nome único por projeto sem diferenciar caixa), para dar erro inline antes de enviar. */
export function validateCanvasName(name: string, siblings: Array<{ id: string; name: string }>, ownId: string | null): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Informe um nome para o canvas.';
  if ([...trimmed].length > MAX_CANVAS_NAME) return `Use até ${MAX_CANVAS_NAME} caracteres.`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return 'O nome contém caracteres inválidos.';
  if (siblings.some((item) => item.id !== ownId && item.name.trim().toLowerCase() === trimmed.toLowerCase())) return 'Já existe um canvas com esse nome neste projeto.';
  return null;
}

export const copyName = (name: string, siblings: Array<{ name: string }>): string => {
  const used = new Set(siblings.map((item) => item.name.trim().toLowerCase()));
  const base = `${name} (cópia)`;
  if (!used.has(base.toLowerCase())) return base.slice(0, MAX_CANVAS_NAME);
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${name} (cópia ${index})`;
    if (!used.has(candidate.toLowerCase())) return candidate.slice(0, MAX_CANVAS_NAME);
  }
  return `${name} ${Date.now()}`.slice(0, MAX_CANVAS_NAME);
};

export type CanvasOrder = 'created' | 'name' | 'recent';
export const CANVAS_ORDER_LABEL: Record<CanvasOrder, string> = { created: 'Ordem de criação', name: 'Nome (A→Z)', recent: 'Alterados recentemente' };

/** Filtra por nome (sem acento/caixa) e ordena sem alterar a lista original. */
export function orderCanvases<T extends { name: string; createdAt: string; updatedAt: string }>(items: T[], order: CanvasOrder, query = ''): T[] {
  const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const term = fold(query.trim());
  const shown = term ? items.filter((item) => fold(item.name).includes(term)) : [...items];
  if (order === 'name') return shown.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  if (order === 'recent') return shown.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return shown.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}
