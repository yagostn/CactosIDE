import type { ITheme } from '@xterm/xterm';
import { readStoredPreferences } from './preferences-storage';

export type TerminalThemeId =
  | 'black'
  | 'white'
  | 'gray'
  | 'dracula'
  | 'tokyo-night'
  | 'catppuccin'
  | 'nord'
  | 'gruvbox'
  | 'one-dark'
  | 'github-dark'
  | 'custom';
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

const ansi = (colors: string[]): Pick<ITheme, 'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white' | 'brightBlack' | 'brightRed' | 'brightGreen' | 'brightYellow' | 'brightBlue' | 'brightMagenta' | 'brightCyan' | 'brightWhite'> => ({
  black: colors[0], red: colors[1], green: colors[2], yellow: colors[3], blue: colors[4], magenta: colors[5], cyan: colors[6], white: colors[7],
  brightBlack: colors[8], brightRed: colors[9], brightGreen: colors[10], brightYellow: colors[11], brightBlue: colors[12], brightMagenta: colors[13], brightCyan: colors[14], brightWhite: colors[15],
});

/** Temas com paleta ANSI própria. Preto, cinza e branco continuam derivados da luminosidade do fundo. */
export const TERMINAL_THEMES: Record<Exclude<TerminalThemeId, 'custom'>, ITheme> = {
  black: { background: '#0a0b0d', foreground: '#e6e8eb', cursor: '#10ad78', cursorAccent: '#0a0b0d', selectionBackground: '#25423a' },
  gray: { background: '#23262b', foreground: '#dfe3e8', cursor: '#10ad78', cursorAccent: '#23262b', selectionBackground: '#3b4a45' },
  white: { background: '#fbfbfa', foreground: '#1f2328', cursor: '#0b7a55', cursorAccent: '#fbfbfa', selectionBackground: '#bfe6d6' },
  dracula: { background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', cursorAccent: '#282a36', selectionBackground: '#44475a', ...ansi(['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2', '#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff']) },
  'tokyo-night': { background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', cursorAccent: '#1a1b26', selectionBackground: '#33467c', ...ansi(['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6', '#414868', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#c0caf5']) },
  catppuccin: { background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc', cursorAccent: '#1e1e2e', selectionBackground: '#45475a', ...ansi(['#45475a', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#bac2de', '#585b70', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#a6adc8']) },
  nord: { background: '#2e3440', foreground: '#d8dee9', cursor: '#d8dee9', cursorAccent: '#2e3440', selectionBackground: '#434c5e', ...ansi(['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0', '#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4']) },
  gruvbox: { background: '#282828', foreground: '#ebdbb2', cursor: '#ebdbb2', cursorAccent: '#282828', selectionBackground: '#504945', ...ansi(['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984', '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2']) },
  'one-dark': { background: '#282c34', foreground: '#abb2bf', cursor: '#528bff', cursorAccent: '#282c34', selectionBackground: '#3e4451', ...ansi(['#282c34', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#abb2bf', '#5c6370', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#ffffff']) },
  'github-dark': { background: '#0d1117', foreground: '#c9d1d9', cursor: '#58a6ff', cursorAccent: '#0d1117', selectionBackground: '#264f78', ...ansi(['#484f58', '#ff7b72', '#3fb950', '#d29922', '#58a6ff', '#bc8cff', '#39c5cf', '#b1bac4', '#6e7681', '#ffa198', '#56d364', '#e3b341', '#79c0ff', '#d2a8ff', '#56d4dd', '#f0f6fc']) },
};

export const TERMINAL_THEME_OPTIONS: Array<{ id: TerminalThemeId; label: string }> = [
  { id: 'black', label: 'Cactos' },
  { id: 'gray', label: 'Cinza' },
  { id: 'white', label: 'Branco' },
  { id: 'dracula', label: 'Dracula' },
  { id: 'tokyo-night', label: 'Tokyo Night' },
  { id: 'catppuccin', label: 'Catppuccin' },
  { id: 'nord', label: 'Nord' },
  { id: 'gruvbox', label: 'Gruvbox' },
  { id: 'one-dark', label: 'One Dark' },
  { id: 'github-dark', label: 'GitHub Escuro' },
  { id: 'custom', label: 'Personalizado' },
];

export function isTerminalThemeId(value: unknown): value is TerminalThemeId {
  return typeof value === 'string' && TERMINAL_THEME_OPTIONS.some((option) => option.id === value);
}

/**
 * Ícones do Powerline/Oh My Zsh/Starship ficam na área privada do Unicode. Nenhuma fonte de texto os tem:
 * fica no início da pilha para que o xterm meça os glifos Powerline com a mesma fonte
 * que os desenha; fontes de texto e fontes do sistema completam os demais caracteres.
 */
export const NERD_FALLBACKS = '"MesloLGM Nerd Font Mono", "MesloLGS Nerd Font Mono", "JetBrainsMono Nerd Font Mono", "FiraCode Nerd Font Mono", "Hack Nerd Font Mono", "Cascadia Code NF", "Symbols Nerd Font Mono", "MesloLGS NF", "MesloLGM Nerd Font Mono", "Fira Code", "Hack", "Cascadia Code"';

const FONT_STACKS: Record<string, string> = {
  'SF Mono': `${NERD_FALLBACKS}, SFMono-Regular, Menlo, monospace`,
  'JetBrains Mono': `${NERD_FALLBACKS}, JetBrains Mono, monospace`,
  Menlo: `${NERD_FALLBACKS}, Menlo, monospace`,
  'Geist Mono': `${NERD_FALLBACKS}, Geist Mono, monospace`,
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
    // Temas nomeados já trazem os 16 ANSI. Os três temas antigos recebem a paleta clara ou escura.
    return base.red ? base : { ...base, ...paletteFor(base.background ?? '#000') };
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
  const theme = isTerminalThemeId(stored.terminalTheme) ? stored.terminalTheme : 'black';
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
