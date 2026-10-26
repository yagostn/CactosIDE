import { describe, expect, it } from 'vitest';
import { resolveShortcut } from './shortcuts';

const base = { key: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
// jsdom reporta navigator.platform vazio: o modificador principal é Ctrl.
const mod = { ctrlKey: true };

describe('resolveShortcut', () => {
  it('mapeia os atalhos principais', () => {
    expect(resolveShortcut({ ...base, ...mod, key: 'k' })).toBe('command-palette');
    expect(resolveShortcut({ ...base, ...mod, key: 'b' })).toBe('toggle-sidebar');
    expect(resolveShortcut({ ...base, ...mod, altKey: true, key: 'b' })).toBe('toggle-right-panel');
    expect(resolveShortcut({ ...base, ...mod, key: ',' })).toBe('open-settings');
    expect(resolveShortcut({ ...base, ...mod, key: 't' })).toBe('new-terminal');
    expect(resolveShortcut({ ...base, ...mod, key: 'w' })).toBe('close-tab');
    expect(resolveShortcut({ ...base, ...mod, key: '3' })).toBe('select-tab');
  });

  it('mapeia as abas do painel direito com Shift', () => {
    expect(resolveShortcut({ ...base, ...mod, shiftKey: true, key: 'E' })).toBe('right-files');
    expect(resolveShortcut({ ...base, ...mod, shiftKey: true, key: 'g' })).toBe('right-git');
    expect(resolveShortcut({ ...base, ...mod, shiftKey: true, key: 'y' })).toBe('right-processes');
    expect(resolveShortcut({ ...base, ...mod, shiftKey: true, key: 'k' })).toBeNull();
  });

  it('alterna abas com Ctrl+Tab e Ctrl+Shift+Tab', () => {
    expect(resolveShortcut({ ...base, ctrlKey: true, key: 'Tab' })).toBe('next-tab');
    expect(resolveShortcut({ ...base, ctrlKey: true, shiftKey: true, key: 'Tab' })).toBe('previous-tab');
  });

  it('ignora teclas sem modificador e combinações não mapeadas', () => {
    expect(resolveShortcut({ ...base, key: 'k' })).toBeNull();
    expect(resolveShortcut({ ...base, ...mod, shiftKey: true, key: 'k' })).toBeNull();
    expect(resolveShortcut({ ...base, ...mod, key: 'z' })).toBeNull();
  });
});
