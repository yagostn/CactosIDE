import type { Preferences } from './preferences';

export type VscodeImportItem = {
  id: string;
  label: string;
  /** Valor atual na Cactos → valor do VS Code já convertido. */
  from: string;
  to: string;
  changed: boolean;
  patch: Partial<Preferences>;
};

const FONT_ALIASES: Array<[string, string]> = [['jetbrains', 'JetBrains Mono'], ['sf mono', 'SF Mono'], ['menlo', 'Menlo'], ['geist', 'Geist Mono']];
const yesNo = (value: boolean) => (value ? 'ligado' : 'desligado');

/**
 * Converte só o que a Cactos realmente aplica no editor (Monaco). Valores inválidos ou sem equivalente
 * são ignorados — nunca aparecem como "importados".
 */
export function mapVscodeSettings(values: Record<string, unknown>, current: Preferences): VscodeImportItem[] {
  const items: VscodeImportItem[] = [];
  const push = (id: string, label: string, from: string, to: string, patch: Partial<Preferences>) => items.push({ id, label, from, to, changed: from !== to, patch });

  const family = values['editor.fontFamily'];
  if (typeof family === 'string') {
    const normalized = family.toLowerCase();
    const font = FONT_ALIASES.find(([needle]) => normalized.includes(needle))?.[1];
    if (font) push('editor.fontFamily', 'Fonte do editor', current.editorFont, font, { editorFont: font });
  }
  const size = values['editor.fontSize'];
  if (typeof size === 'number' && Number.isFinite(size)) {
    const next = Math.min(16, Math.max(11, Math.round(size)));
    push('editor.fontSize', 'Tamanho da fonte', String(current.editorFontSize), String(next), { editorFontSize: next });
  }
  const tab = values['editor.tabSize'];
  if (typeof tab === 'number' && Number.isFinite(tab) && tab > 0) {
    const next = tab >= 8 ? 8 : tab >= 4 ? 4 : 2;
    push('editor.tabSize', 'Tamanho da tabulação', String(current.tabSize), String(next), { tabSize: next });
  }
  const wrap = values['editor.wordWrap'];
  if (typeof wrap === 'boolean' || typeof wrap === 'string') {
    const next = wrap === true || wrap === 'on';
    push('editor.wordWrap', 'Quebra de linha', yesNo(current.wordWrap), yesNo(next), { wordWrap: next });
  }
  const ligatures = values['editor.fontLigatures'];
  if (typeof ligatures === 'boolean' || typeof ligatures === 'string') {
    const next = ligatures === true || ligatures === 'true';
    push('editor.fontLigatures', 'Ligaduras', yesNo(current.ligatures), yesNo(next), { ligatures: next });
  }
  const minimap = values['editor.minimap.enabled'];
  if (typeof minimap === 'boolean') push('editor.minimap.enabled', 'Minimapa', yesNo(current.minimap), yesNo(minimap), { minimap });
  return items;
}

/** Valores atuais das chaves que serão alteradas, para o "Desfazer importação". */
export function snapshotFor(items: VscodeImportItem[], current: Preferences): Partial<Preferences> {
  const snapshot: Record<string, unknown> = {};
  for (const item of items) for (const key of Object.keys(item.patch)) snapshot[key] = current[key as keyof Preferences];
  return snapshot as Partial<Preferences>;
}

/** Matriz honesta de compatibilidade: a Cactos usa Monaco, que não executa extensões do VS Code. */
export const VSCODE_COMPAT = [
  { kind: 'Configurações do editor', status: 'Importável', detail: 'Fonte, tamanho, tabulação, quebra de linha, ligaduras e minimapa (seleção individual).' },
  { kind: 'Atalhos (keybindings)', status: 'Não suportado', detail: 'A Cactos ainda não tem remapeamento de atalhos; nada é lido nem importado.' },
  { kind: 'Snippets', status: 'Não suportado', detail: 'Ainda não há gerenciador de snippets no editor.' },
  { kind: 'Temas do VS Code', status: 'Não suportado', detail: 'Os temas da IDE são próprios; temas de extensões não são convertidos.' },
  { kind: 'Extensões', status: 'Não suportado', detail: 'O editor (Monaco) não possui host de extensões do VS Code. Nenhuma extensão é instalada ou executada.' },
] as const;
