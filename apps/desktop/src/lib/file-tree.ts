export const joinPath = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);
export const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
export const baseName = (path: string) => path.split('/').pop() ?? path;

/** "a.txt" -> "a cópia.txt" -> "a cópia 2.txt" evitando nomes existentes. */
export function uniqueCopyName(name: string, existing: Set<string>): string {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let candidate = `${stem} cópia${ext}`;
  for (let index = 2; existing.has(candidate); index += 1) candidate = `${stem} cópia ${index}${ext}`;
  return candidate;
}

/** Valida um nome simples de arquivo/pasta criado pelo usuário. */
export function validateEntryName(name: string, siblings: Set<string>, current?: string): string | null {
  const value = name.trim();
  if (!value) return 'Informe um nome.';
  if (/[\\/\0\n\r]/.test(value)) return 'O nome não pode conter barras ou quebras de linha.';
  if (value === '.' || value === '..') return 'Nome inválido.';
  if (value.length > 200) return 'Nome muito longo.';
  if (value !== current && siblings.has(value)) return 'Já existe um item com este nome.';
  return null;
}

export type TreeRow =
  | { kind: 'entry'; path: string; name: string; depth: number; directory: boolean; symlink: boolean; expanded: boolean; loading: boolean }
  | { kind: 'status'; key: string; depth: number; text: string; tone: 'muted' | 'error' }
  | { kind: 'draft'; key: string; depth: number; parent: string; draftKind: 'file' | 'folder' };

export type DirState = { entries: Array<{ name: string; relativePath: string; kind: string; size: number; symlink?: boolean }> | null; loading: boolean; error: string | null };

/** Achata a árvore em linhas visíveis (respeitando pastas expandidas). */
export function flattenTree(
  dirs: Map<string, DirState>,
  expanded: Set<string>,
  options: { showHidden: boolean; hidden?: Set<string>; draft?: { parent: string; kind: 'file' | 'folder' } | null },
): TreeRow[] {
  const rows: TreeRow[] = [];
  const visit = (directory: string, depth: number) => {
    const state = dirs.get(directory);
    if (options.draft && options.draft.parent === directory)
      rows.push({ kind: 'draft', key: `draft:${directory}`, depth, parent: directory, draftKind: options.draft.kind });
    if (!state) return;
    if (state.error) rows.push({ kind: 'status', key: `error:${directory}`, depth, text: state.error, tone: 'error' });
    for (const entry of state.entries ?? []) {
      if (!options.showHidden && entry.name.startsWith('.')) continue;
      if (options.hidden?.has(entry.relativePath)) continue;
      const directoryEntry = entry.kind === 'directory';
      const isExpanded = directoryEntry && expanded.has(entry.relativePath);
      rows.push({
        kind: 'entry',
        path: entry.relativePath,
        name: entry.name,
        depth,
        directory: directoryEntry,
        symlink: Boolean(entry.symlink),
        expanded: isExpanded,
        loading: directoryEntry && Boolean(dirs.get(entry.relativePath)?.loading),
      });
      if (isExpanded) visit(entry.relativePath, depth + 1);
    }
    if (state.loading && !state.entries) rows.push({ kind: 'status', key: `loading:${directory}`, depth, text: 'Carregando…', tone: 'muted' });
    if (!state.loading && !state.error && state.entries?.length === 0)
      rows.push({ kind: 'status', key: `empty:${directory}`, depth, text: 'Pasta vazia', tone: 'muted' });
  };
  visit('', 0);
  return rows;
}
