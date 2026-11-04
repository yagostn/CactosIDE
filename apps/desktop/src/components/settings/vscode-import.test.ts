import { describe, expect, it } from 'vitest';
import { DEFAULTS } from './preferences';
import { mapVscodeSettings, snapshotFor, VSCODE_COMPAT } from './vscode-import';

describe('mapVscodeSettings', () => {
  it('converte só o que a Cactos aplica e marca o que muda', () => {
    const items = mapVscodeSettings({ 'editor.fontFamily': "'JetBrains Mono', monospace", 'editor.fontSize': 14.4, 'editor.tabSize': 4, 'editor.wordWrap': 'off', 'editor.fontLigatures': true, 'editor.minimap.enabled': false }, DEFAULTS);
    expect(items.map((item) => item.id)).toEqual(['editor.fontFamily', 'editor.fontSize', 'editor.tabSize', 'editor.wordWrap', 'editor.fontLigatures', 'editor.minimap.enabled']);
    expect(items.find((item) => item.id === 'editor.fontSize')).toMatchObject({ from: '13', to: '14', patch: { editorFontSize: 14 }, changed: true });
    expect(items.find((item) => item.id === 'editor.fontLigatures')?.changed).toBe(false);
    expect(items.find((item) => item.id === 'editor.wordWrap')?.patch).toEqual({ wordWrap: false });
  });

  it('ignora valores inválidos, fontes sem equivalente e chaves desconhecidas', () => {
    const items = mapVscodeSettings({ 'editor.fontFamily': 'Comic Sans', 'editor.fontSize': 'grande', 'editor.tabSize': -2, 'workbench.colorTheme': 'Dracula' }, DEFAULTS);
    expect(items).toEqual([]);
  });

  it('limita tamanho de fonte e arredonda a tabulação', () => {
    const [size, tab] = mapVscodeSettings({ 'editor.fontSize': 40, 'editor.tabSize': 3 }, DEFAULTS);
    expect(size.patch).toEqual({ editorFontSize: 16 });
    expect(tab.patch).toEqual({ tabSize: 2 });
  });

  it('o snapshot guarda os valores atuais para desfazer', () => {
    const items = mapVscodeSettings({ 'editor.fontSize': 15, 'editor.minimap.enabled': false }, DEFAULTS);
    expect(snapshotFor(items, DEFAULTS)).toEqual({ editorFontSize: DEFAULTS.editorFontSize, minimap: DEFAULTS.minimap });
  });

  it('a matriz nunca declara extensões, temas, atalhos ou snippets como importáveis', () => {
    for (const row of VSCODE_COMPAT.filter((item) => item.kind !== 'Configurações do editor')) expect(row.status).toBe('Não suportado');
  });
});
