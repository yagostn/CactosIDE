import { describe, expect, it, vi } from 'vitest';

vi.mock('./platform', () => ({ isMac: true, modKey: '⌘' }));
import { DEFAULT_VOICE_SHORTCUT, formatShortcut, matchesShortcut, parseShortcut, reservedReason, shortcutFromEvent, shortcutKeyCode } from './shortcut';

const ev = (code: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({ code, key: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

describe('atalhos de teclado', () => {
  it('interpreta e rejeita textos inválidos', () => {
    expect(parseShortcut(DEFAULT_VOICE_SHORTCUT)).toEqual({ mods: ['Mod', 'Shift'], key: 'M' });
    for (const bad of ['', 'M', 'Shift+M', 'Mod+', 'Mod+Mod+M', 'Mod+Enter', 'Foo+M', 'Mod+Shift+Alt+Ctrl+M', 'Mod+ç']) expect(parseShortcut(bad), bad).toBeNull();
    expect(parseShortcut('Alt+Space')).toEqual({ mods: ['Alt'], key: 'Space' });
    expect(parseShortcut('Ctrl+F9')?.key).toBe('F9');
  });

  it('o evento é reconhecido pela tecla física, com modificadores exatos (no macOS Mod = ⌘)', () => {
    expect(matchesShortcut(ev('KeyM', { metaKey: true, shiftKey: true }), 'Mod+Shift+M')).toBe(true);
    expect(matchesShortcut(ev('KeyM', { metaKey: true }), 'Mod+Shift+M')).toBe(false);
    expect(matchesShortcut(ev('KeyM', { metaKey: true, shiftKey: true, altKey: true }), 'Mod+Shift+M')).toBe(false);
    expect(matchesShortcut(ev('KeyM', { ctrlKey: true, shiftKey: true }), 'Mod+Shift+M')).toBe(false);
    expect(matchesShortcut(ev('Space', { altKey: true }), 'Alt+Space')).toBe(true);
    expect(matchesShortcut(ev('KeyM', { metaKey: true, shiftKey: true }), 'inválido')).toBe(false);
  });

  it('capturar um atalho: ignora só-modificador e Shift sozinho; Ctrl literal no Mac vira "Ctrl"', () => {
    expect(shortcutFromEvent(ev('ShiftLeft', { shiftKey: true }))).toBeNull();
    expect(shortcutFromEvent(ev('KeyA', { shiftKey: true }))).toBeNull();
    expect(shortcutFromEvent(ev('Enter', { metaKey: true }))).toBeNull();
    expect(shortcutFromEvent(ev('KeyJ', { metaKey: true, altKey: true }))).toBe('Mod+Alt+J');
    expect(shortcutFromEvent(ev('Digit7', { ctrlKey: true }))).toBe('Ctrl+7');
  });

  it('formata para exibição e expõe a tecla principal para o modo "segurar para falar"', () => {
    expect(formatShortcut('Mod+Shift+M')).toBe('⌘ ⇧ M');
    expect(formatShortcut('Alt+Space')).toBe('⌥ Espaço');
    expect(formatShortcut('lixo')).toBe('');
    expect(shortcutKeyCode('Mod+Shift+M')).toBe('KeyM');
    expect(shortcutKeyCode('Alt+Space')).toBe('Space');
    expect(shortcutKeyCode('x')).toBeNull();
  });

  it('recusa atalhos que o sistema, o editor ou o terminal já usam', () => {
    expect(reservedReason('Mod+C')).toBe('copiar');
    expect(reservedReason('Ctrl+C')).toMatch(/interromper/);
    expect(reservedReason('Mod+Shift+M')).toBeNull();
  });
});
