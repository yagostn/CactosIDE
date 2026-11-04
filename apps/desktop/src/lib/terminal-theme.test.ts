import { describe, expect, it } from 'vitest';
import { contrastRatio, customThemeProblem, NERD_FALLBACKS, readTerminalPreferences, resolveTerminalTheme, TERMINAL_THEMES } from './terminal-theme';

describe('tema do terminal', () => {
  it('calcula contraste WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#777777', '#808080')!).toBeLessThan(1.2);
    expect(contrastRatio('vermelho', '#000')).toBeNull();
  });

  it('rejeita tema personalizado ilegível e cai para o preto', () => {
    const custom = { background: '#222222', foreground: '#2a2a2a', cursor: '#10ad78', selection: '#333333' };
    expect(customThemeProblem(custom)).toMatch(/contraste/i);
    expect(resolveTerminalTheme({ theme: 'custom', custom }).background).toBe(TERMINAL_THEMES.black.background);
  });

  it('aplica o tema personalizado legível e ajusta a paleta ANSI ao fundo claro', () => {
    const custom = { background: '#ffffff', foreground: '#111111', cursor: '#0b7a55', selection: '#cce8dc' };
    expect(customThemeProblem(custom)).toBeNull();
    const theme = resolveTerminalTheme({ theme: 'custom', custom });
    expect(theme.background).toBe('#ffffff');
    expect(theme.red).toBe('#cf222e');
    expect(resolveTerminalTheme({ theme: 'black', custom }).red).toBe('#f2777a');
  });

  it('todos os temas embutidos têm contraste mínimo', () => {
    for (const theme of Object.values(TERMINAL_THEMES)) {
      expect(contrastRatio(theme.foreground!, theme.background!)!).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('prioriza uma Nerd Font monoespaçada completa para o atlas do xterm', () => {
    expect(NERD_FALLBACKS.indexOf('"MesloLGM Nerd Font Mono"')).toBeLessThan(NERD_FALLBACKS.indexOf('"Symbols Nerd Font Mono"'));
    expect(readTerminalPreferences().fontFamily).toContain(NERD_FALLBACKS);
    expect(readTerminalPreferences().fontFamily).toMatch(/^"MesloLGM Nerd Font Mono", /);
  });
});
