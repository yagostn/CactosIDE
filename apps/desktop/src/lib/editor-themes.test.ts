import { describe, expect, it, vi } from 'vitest';
import { EDITOR_THEMES, effectivePalette, isEditorThemeId, monacoThemeName, normalizeEditorTheme, registerEditorThemes } from './editor-themes';

describe('temas do editor', () => {
  it('ids únicos, cores hexadecimais válidas e variedade de temas escuros e claros', () => {
    expect(new Set(EDITOR_THEMES.map((t) => t.id)).size).toBe(EDITOR_THEMES.length);
    for (const theme of EDITOR_THEMES) for (const color of Object.values(theme.palette)) expect(color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(EDITOR_THEMES.filter((t) => t.kind === 'light').length).toBeGreaterThanOrEqual(2);
    expect(EDITOR_THEMES.filter((t) => t.kind === 'dark').length).toBeGreaterThanOrEqual(8);
  });

  it('há um tema escuro de fundo preto puro (#000000), com texto de alto contraste', () => {
    const black = EDITOR_THEMES.find((theme) => theme.id === 'cactos-black')!;
    expect(black).toMatchObject({ name: 'Cactos Preto', kind: 'dark' });
    expect(black.palette.background).toBe('#000000');
    const lum = (hexColor: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hexColor.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    for (const key of ['foreground', 'string', 'keyword', 'number', 'function', 'type'] as const) expect((lum(black.palette[key]) + 0.05) / (lum('#000000') + 0.05)).toBeGreaterThanOrEqual(4.5);
    expect(monacoThemeName('cactos-black', true)).toBe('cactos-cactos-black');
  });

  it('automático segue a IDE; escolhas explícitas independem dela', () => {
    expect(monacoThemeName('auto', false)).toBe('vs-dark');
    expect(monacoThemeName('auto', true)).toBe('vs');
    expect(monacoThemeName('dracula', true)).toBe('cactos-dracula');
    expect(monacoThemeName('vs', false)).toBe('vs');
    expect(effectivePalette('auto', true).id).toBe('vs');
    expect(effectivePalette('nord', false).id).toBe('nord');
  });

  it('valores inválidos viram "auto" (configuração antiga ou corrompida nunca quebra o editor)', () => {
    expect(normalizeEditorTheme(undefined)).toBe('auto');
    expect(normalizeEditorTheme('inventado')).toBe('auto');
    expect(normalizeEditorTheme(42)).toBe('auto');
    expect(normalizeEditorTheme('github-dark')).toBe('github-dark');
    expect(isEditorThemeId('nord')).toBe(true);
  });

  it('registra no Monaco só os temas próprios, com base escura/clara, regras de token e cores do editor', () => {
    const defineTheme = vi.fn();
    registerEditorThemes({ editor: { defineTheme } });
    const names = defineTheme.mock.calls.map((call) => call[0]);
    expect(names).not.toContain('cactos-vs');
    expect(names).not.toContain('cactos-vs-dark');
    expect(names).toContain('cactos-dracula');
    expect(names).toHaveLength(EDITOR_THEMES.length - 2);
    const dracula = defineTheme.mock.calls.find((call) => call[0] === 'cactos-dracula')![1];
    expect(dracula.base).toBe('vs-dark');
    expect(dracula.colors['editor.background']).toBe('#282a36');
    expect(dracula.rules.find((rule: { token: string }) => rule.token === 'keyword').foreground).toBe('ff79c6');
    expect(defineTheme.mock.calls.find((call) => call[0] === 'cactos-github-light')![1].base).toBe('vs');
  });
});
