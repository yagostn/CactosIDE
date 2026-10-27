import type { ITheme } from '@xterm/xterm';
import { readStoredPreferences } from './preferences-storage';

export type TerminalThemeId = 'black' | 'white' | 'gray' | 'custom';
export type TerminalCustomColors = { background: string; foreground: string; cursor: string; selection: string };

export type TerminalPreferences = {
  theme: TerminalThemeId;
  custom: TerminalCustomColors;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorBlink: boolean;
  scrollback: number;
  confirmCloseRunning: boolean;
};

const ANSI_DARK = ['#1f2328', '#f2777a', '#7ee2a8', '#f2c97d', '#6cb6ff', '#c792ea', '#56d4dd', '#cfd6de', '#5b6470', '#ff938f', '#9af0c0', '#ffd98f', '#8ccaff', '#d8a8f2', '#7ce6ee', '#ffffff'];
const ANSI_LIGHT = ['#24292f', '#cf222e', '#116329', '#7d4e00', '#0550ae', '#8250df', '#1b7c83', '#57606a', '#6e7781', '#a40e26', '#1a7f37', '#9a6700', '#0969da', '#a475f9', '#3192aa', '#8c959f'];

export const TERMINAL_THEMES: Record<Exclude<TerminalThemeId, 'custom'>, ITheme> = {
  black: { background: '#0a0b0d', foreground: '#e6e8eb', cursor: '#10ad78', cursorAccent: '#0a0b0d', selectionBackground: '#25423a' },
  gray: { background: '#23262b', foreground: '#dfe3e8', cursor: '#10ad78', cursorAccent: '#23262b', selectionBackground: '#3b4a45' },
  white: { background: '#fbfbfa', foreground: '#1f2328', cursor: '#0b7a55', cursorAccent: '#fbfbfa', selectionBackground: '#bfe6d6' },
};

/**
 * Ícones do Powerline/Oh My Zsh/Starship ficam na área privada do Unicode. Nenhuma fonte de texto os tem:
 * tenta Nerd Fonts instaladas (como o Orca) e termina na fonte de símbolos embutida (`/fonts`).
 */
export const NERD_FALLBACKS = '"MesloLGS Nerd Font Mono", "MesloLGS NF", "MesloLGM Nerd Font Mono", "JetBrainsMono Nerd Font Mono", "FiraCode Nerd Font Mono", "Hack Nerd Font Mono", "Symbols Nerd Font Mono"';

const FONT_STACKS: Record<string, string> = {
  'SF Mono': `SFMono-Regular, Menlo, ${NERD_FALLBACKS}, monospace`,
  'JetBrains Mono': `JetBrains Mono, ${NERD_FALLBACKS}, monospace`,
  Menlo: `Menlo, ${NERD_FALLBACKS}, monospace`,
  'Geist Mono': `Geist Mono, ${NERD_FALLBACKS}, monospace`,
};

function hexToRgb(hex: string): [number, number, number] | null {
  const match = hex.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!match) return null;
  const value = match[1].length === 3 ? match[1].replace(/./g, (char) => char + char) : match[1];
  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16)) as [number, number, number];
}

function luminance([r, g, b]: [number, number, number]): number {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Razão de contraste WCAG entre duas cores hex; null quando alguma cor é inválida. */
export function contrastRatio(foreground: string, background: string): number | null {
  const fg = hexToRgb(foreground);
  const bg = hexToRgb(background);
  if (!fg || !bg) return null;
  const [light, dark] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

export const MIN_TERMINAL_CONTRAST = 4.5;

export function customThemeProblem(custom: TerminalCustomColors): string | null {
  const ratio = contrastRatio(custom.foreground, custom.background);
  if (ratio === null) return 'Use cores no formato #rrggbb.';
  if (ratio < MIN_TERMINAL_CONTRAST)
    return `Contraste ${ratio.toFixed(1)}:1 insuficiente; use pelo menos ${MIN_TERMINAL_CONTRAST}:1 entre texto e fundo.`;
  return null;
}

export function resolveTerminalTheme(preferences: Pick<TerminalPreferences, 'theme' | 'custom'>): ITheme {
  if (preferences.theme !== 'custom') {
    const base = TERMINAL_THEMES[preferences.theme];
    return { ...base, ...paletteFor(base.background ?? '#000') };
  }
  // Tema personalizado inválido ou ilegível cai para o preto, nunca para texto invisível.
  if (customThemeProblem(preferences.custom)) return resolveTerminalTheme({ theme: 'black', custom: preferences.custom });
  const { background, foreground, cursor, selection } = preferences.custom;
  return { background, foreground, cursor, cursorAccent: background, selectionBackground: selection, ...paletteFor(background) };
}

function paletteFor(background: string): ITheme {
  const rgb = hexToRgb(background);
  const light = rgb ? luminance(rgb) > 0.4 : false;
  const colors = light ? ANSI_LIGHT : ANSI_DARK;
  const names = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const;
  return Object.fromEntries(names.map((name, index) => [name, colors[index]])) as ITheme;
}

export function readTerminalPreferences(): TerminalPreferences {
  let stored: Record<string, unknown> = {};
  try {
    stored = JSON.parse(readStoredPreferences() ?? '{}') as Record<string, unknown>;
  } catch {
    stored = {};
  }
  const theme = (['black', 'white', 'gray', 'custom'] as const).find((id) => id === stored.terminalTheme) ?? 'black';
  const custom = (typeof stored.terminalCustom === 'object' && stored.terminalCustom !== null ? stored.terminalCustom : {}) as Partial<TerminalCustomColors>;
  const number = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  return {
    theme,
    custom: {
      background: custom.background ?? '#0b0d10',
      foreground: custom.foreground ?? '#e6e6e6',
      cursor: custom.cursor ?? '#10ad78',
      selection: custom.selection ?? '#2a3b34',
    },
    fontFamily: FONT_STACKS[typeof stored.terminalFont === 'string' ? stored.terminalFont : 'Geist Mono'] ?? FONT_STACKS['Geist Mono'],
    fontSize: number(stored.terminalFontSize, 12, 9, 24),
    lineHeight: number(stored.terminalLineHeight, 1.25, 1, 2),
    cursorBlink: stored.terminalCursorBlink !== false,
    scrollback: number(stored.scrollback, 5000, 500, 100000),
    confirmCloseRunning: stored.confirmCloseRunningTerminal !== false,
  };
}
