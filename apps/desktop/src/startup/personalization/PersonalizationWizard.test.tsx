import { describe, expect, it, vi } from 'vitest';
import { applyThemeMode, fontOptions, MONO_FONTS, themeModeOf } from './PersonalizationWizard';
import { shellName } from './TerminalStep';

describe('personalização: aparência e editor', () => {
  it('modo escuro/claro/sistema converte nas preferências reais', () => {
    const update = vi.fn();
    applyThemeMode('light', update);
    applyThemeMode('system', update);
    expect(update).toHaveBeenCalledWith('followSystem', false);
    expect(update).toHaveBeenCalledWith('theme', 'Daylight');
    expect(update).toHaveBeenCalledWith('followSystem', true);
    expect(themeModeOf({ followSystem: true, theme: 'Obsidian' })).toBe('system');
    expect(themeModeOf({ followSystem: false, theme: 'Paper' })).toBe('light');
    expect(themeModeOf({ followSystem: false, theme: 'Nord' })).toBe('dark');
  });

  it('só oferece fontes que o editor e o terminal realmente aplicam e informa a disponibilidade', () => {
    const options = fontOptions(['Menlo']);
    expect(options.map((option) => option.value)).toEqual([...MONO_FONTS]);
    const hint = (name: string) => options.find((option) => option.value === name)?.hint;
    expect(hint('Geist Mono')).toBe('incluída no app');
    expect(hint('Menlo')).toBe('instalada');
    expect(hint('JetBrains Mono')).toBe('não instalada · usa Geist Mono');
  });

  it('nome do shell vem do último segmento do caminho', () => {
    expect(shellName('/bin/zsh')).toBe('zsh');
    expect(shellName('C:\\Windows\\System32\\cmd.exe')).toBe('cmd.exe');
    expect(shellName('fish')).toBe('fish');
  });
});
