import { useEffect, useState } from 'react';
import { normalizeEditorTheme } from '../../lib/editor-themes';
import { isTerminalThemeId, type TerminalThemeId } from '../../lib/terminal-theme';
import { PREFERENCES_STORAGE_KEY, readStoredPreferences } from '../../lib/preferences-storage';

export type ThemeName =
  | 'Dark'
  | 'Obsidian'
  | 'Midnight'
  | 'Aurora'
  | 'Graphite'
  | 'Nord'
  | 'Solarized Dark'
  | 'Dracula'
  | 'One Dark'
  | 'GitHub Dark'
  | 'Tokyo Night'
  | 'Catppuccin Mocha'
  | 'Monokai Pro'
  | 'GitHub Light'
  | 'Daylight'
  | 'Paper';
export type AccentName = 'Indigo' | 'Blue' | 'Emerald' | 'Amber' | 'Violet' | 'Rose' | 'Monochrome';
export type Preferences = {
  theme: ThemeName;
  accent: AccentName;
  density: 'comfortable' | 'compact' | 'minimal';
  followSystem: boolean;
  motion: boolean;
  snapToGrid: boolean;
  minimap: boolean;
  editorFont: string;
  /** Tema do código (Monaco): "auto" segue a IDE ou o id de um tema de `lib/editor-themes`. */
  editorTheme: string;
  editorFontSize: number;
  /** Multiplicador da altura de linha do Monaco (1 a 2). Vira pixels no editor. */
  editorLineHeight: number;
  tabSize: number;
  wordWrap: boolean;
  ligatures: boolean;
  terminalFont: string;
  scrollback: number;
  language: 'pt-BR' | 'en';
  telemetryConsent: boolean;
  terminalTheme: TerminalThemeId;
  terminalCustom: { background: string; foreground: string; cursor: string; selection: string };
  terminalFontSize: number;
  terminalLineHeight: number;
  terminalCursorBlink: boolean;
  confirmCloseRunningTerminal: boolean;
  /** Reutiliza uma única aba de prévia para arquivos abertos por clique simples. */
  previewTabs: boolean;
  /** Ordem visual das abas do workspace. */
  tabOrder: 'manual' | 'recent' | 'alphabetical';
  /** Salva arquivos automaticamente após uma pausa na edição. */
  autoSave: boolean;
  confirmDeleteWorkspace: boolean;
  /** Pasta inicial do terminal global; vazio = pasta do usuário. */
  globalTerminalCwd: string;
  githubAvatars: boolean;
  /** Permissão dada ao agente ao CRIAR uma sessão. O padrão seguro é somente leitura. */
  agentSandbox: 'read-only' | 'workspace-write';
  /** Quanto o agente faz sem perguntar quando pode escrever. */
  agentPermissionMode: 'ask' | 'edits' | 'auto' | 'full';
  /** Enter envia a mensagem (Shift+Enter quebra linha). Desligado: Ctrl/⌘+Enter envia. */
  chatEnterSends: boolean;
};

export const STORAGE_KEY = PREFERENCES_STORAGE_KEY;
export const DEFAULTS: Preferences = {
  theme: 'Dark',
  accent: 'Emerald',
  density: 'compact',
  followSystem: false,
  motion: true,
  snapToGrid: true,
  minimap: true,
  editorFont: 'Geist Mono',
  editorTheme: 'auto',
  editorFontSize: 13,
  editorLineHeight: 1.5,
  tabSize: 2,
  wordWrap: true,
  ligatures: true,
  terminalFont: 'Geist Mono',
  scrollback: 5000,
  language: 'pt-BR',
  telemetryConsent: false,
  terminalTheme: 'black',
  terminalCustom: { background: '#0b0d10', foreground: '#e6e6e6', cursor: '#10ad78', selection: '#2a3b34' },
  terminalFontSize: 12,
  terminalLineHeight: 1.25,
  terminalCursorBlink: true,
  confirmCloseRunningTerminal: true,
  previewTabs: true,
  tabOrder: 'recent',
  autoSave: false,
  confirmDeleteWorkspace: true,
  globalTerminalCwd: '',
  githubAvatars: true,
  agentSandbox: 'read-only',
  agentPermissionMode: 'edits',
  chatEnterSends: true,
};
export const THEMES: Array<{
  name: ThemeName;
  background: string;
  sidebar: string;
  surface: string;
  card: string;
  foreground: string;
}> = [
  {
    name: 'Dark',
    background: '#000000',
    sidebar: '#030303',
    surface: '#070707',
    card: '#0b0b0b',
    foreground: '#f5f5f5',
  },
  {
    name: 'Obsidian',
    background: 'oklch(13% .004 265)',
    sidebar: 'oklch(16% .005 265)',
    surface: 'oklch(19.5% .007 260)',
    card: 'oklch(23% .008 260)',
    foreground: 'oklch(97% 0 0)',
  },
  {
    name: 'Midnight',
    background: 'oklch(15% .03 265)',
    sidebar: 'oklch(18% .035 265)',
    surface: 'oklch(21% .04 265)',
    card: 'oklch(25% .045 265)',
    foreground: 'oklch(96% .01 265)',
  },
  {
    name: 'Aurora',
    background: 'oklch(15% .01 170)',
    sidebar: 'oklch(18% .012 170)',
    surface: 'oklch(21% .015 170)',
    card: 'oklch(25% .018 170)',
    foreground: 'oklch(96% .01 160)',
  },
  {
    name: 'Graphite',
    background: 'oklch(20% 0 0)',
    sidebar: 'oklch(23% 0 0)',
    surface: 'oklch(26% 0 0)',
    card: 'oklch(29% 0 0)',
    foreground: 'oklch(95% 0 0)',
  },
  {
    name: 'Nord',
    background: 'oklch(27% .02 260)',
    sidebar: 'oklch(30% .025 260)',
    surface: 'oklch(33% .028 260)',
    card: 'oklch(36% .03 260)',
    foreground: 'oklch(93% .015 250)',
  },
  {
    name: 'Solarized Dark',
    background: 'oklch(27% .05 220)',
    sidebar: 'oklch(30% .05 220)',
    surface: 'oklch(33% .05 218)',
    card: 'oklch(36% .05 215)',
    foreground: 'oklch(92% .03 90)',
  },
  { name: 'Dracula', background: '#1e1f29', sidebar: '#191a21', surface: '#22232e', card: '#282a36', foreground: '#f8f8f2' },
  { name: 'One Dark', background: '#20242b', sidebar: '#1b1f26', surface: '#242a32', card: '#282c34', foreground: '#e6e6e6' },
  { name: 'GitHub Dark', background: '#0d1117', sidebar: '#010409', surface: '#161b22', card: '#21262d', foreground: '#e6edf3' },
  { name: 'Tokyo Night', background: '#1a1b26', sidebar: '#16161e', surface: '#1f2335', card: '#24283b', foreground: '#c0caf5' },
  { name: 'Catppuccin Mocha', background: '#1e1e2e', sidebar: '#181825', surface: '#24243a', card: '#313244', foreground: '#cdd6f4' },
  { name: 'Monokai Pro', background: '#2d2a2e', sidebar: '#221f22', surface: '#363338', card: '#403e41', foreground: '#fcfcfa' },
  { name: 'GitHub Light', background: '#ffffff', sidebar: '#f6f8fa', surface: '#f6f8fa', card: '#ffffff', foreground: '#1f2328' },
  {
    name: 'Daylight',
    background: 'oklch(99.5% 0 0)',
    sidebar: 'oklch(97.5% .002 265)',
    surface: 'oklch(98.5% .001 265)',
    card: 'white',
    foreground: 'oklch(20% .01 265)',
  },
  {
    name: 'Paper',
    background: 'oklch(97% .008 85)',
    sidebar: 'oklch(94.5% .01 85)',
    surface: 'oklch(96% .008 85)',
    card: 'oklch(98.5% .006 85)',
    foreground: 'oklch(25% .015 60)',
  },
];
export const ACCENTS: Array<{ name: AccentName; color: string }> = [
  { name: 'Indigo', color: 'oklch(58% .2 275)' },
  { name: 'Blue', color: 'oklch(60% .17 250)' },
  { name: 'Emerald', color: 'oklch(60% .13 160)' },
  { name: 'Amber', color: 'oklch(70% .15 70)' },
  { name: 'Violet', color: 'oklch(58% .2 300)' },
  { name: 'Rose', color: 'oklch(60% .19 10)' },
  { name: 'Monochrome', color: 'var(--foreground)' },
];

/** Tons de texto secundário/discreto por família de tema (verificados contra AA em contrast.test.ts). */
export const TEXT_TONES = {
  light: { muted: 'oklch(45% .01 265)', faint: 'oklch(50% .012 265)' },
  dark: { muted: 'oklch(84% .01 265)', faint: 'oklch(77% .012 265)' },
} as const;

export function loadPreferences(): Preferences {
  try {
    const saved = readStoredPreferences();
    if (!saved) return DEFAULTS;
    const parsed = JSON.parse(saved) as Partial<Preferences>;
    const storedTheme = (parsed as { theme?: string }).theme === 'Preto Total' ? 'Dark' : parsed.theme;
    // Mantém arquivos de preferências antigos compatíveis, mas fixa a identidade Cactos em verde.
    const lineHeight = typeof parsed.editorLineHeight === 'number' && Number.isFinite(parsed.editorLineHeight)
      ? Math.min(2, Math.max(1, parsed.editorLineHeight))
      : DEFAULTS.editorLineHeight;
    return {
      ...DEFAULTS,
      ...parsed,
      theme: storedTheme ?? DEFAULTS.theme,
      accent: 'Emerald',
      editorTheme: normalizeEditorTheme(parsed.editorTheme),
      editorLineHeight: lineHeight,
      terminalTheme: isTerminalThemeId(parsed.terminalTheme) ? parsed.terminalTheme : DEFAULTS.terminalTheme,
    };
  } catch {
    return DEFAULTS;
  }
}

let systemThemeListenerRegistered = false;

export function applySavedAppearance(): void {
  const preferences = loadPreferences();
  const root = document.documentElement;
  const theme = preferences.followSystem
    ? window.matchMedia('(prefers-color-scheme: light)').matches
      ? THEMES.find((item) => item.name === 'Daylight')!
      : THEMES.find((item) => item.name === 'Dark')!
    : (THEMES.find((item) => item.name === preferences.theme) ?? THEMES.find((item) => item.name === 'Dark')!);
  root.style.setProperty('--background', theme.background);
  root.style.setProperty('--sidebar', theme.sidebar);
  root.style.setProperty('--surface', theme.surface);
  root.style.setProperty('--card', theme.card);
  root.style.setProperty('--foreground', theme.foreground);
  const light = theme.name === 'Daylight' || theme.name === 'Paper' || theme.name === 'GitHub Light';
  const pureBlack = theme.name === 'Dark';
  root.style.setProperty('--muted-foreground', light ? TEXT_TONES.light.muted : TEXT_TONES.dark.muted);
  root.style.setProperty('--faint', light ? TEXT_TONES.light.faint : TEXT_TONES.dark.faint);
  root.style.setProperty('--hover', light ? 'oklch(90% .006 265)' : pureBlack ? '#141414' : 'oklch(27% .009 255)');
  root.style.setProperty('--border', light ? 'oklch(86% .006 265)' : pureBlack ? '#242424' : 'oklch(30% .01 260)');
  const accent = ACCENTS.find((item) => item.name === 'Emerald')!.color;
  root.style.setProperty('--primary', accent);
  root.style.setProperty('--primary-foreground', '#fff');
  root.dataset.density = preferences.density;
  root.dataset.motion = preferences.motion ? 'enabled' : 'reduced';
  root.dataset.minimap = preferences.minimap ? 'true' : 'false';
  // Use o tema efetivamente aplicado. Quando followSystem está ativo, a
  // preferência salva pode ser diferente do tema que o sistema está usando.
  root.dataset.theme = theme.name.toLowerCase().replaceAll(' ', '-');
  root.lang = preferences.language;

  if (!systemThemeListenerRegistered && typeof window !== 'undefined' && window.matchMedia) {
    systemThemeListenerRegistered = true;
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      if (loadPreferences().followSystem) applySavedAppearance();
    });
  }
}

/** Estado reativo das preferências persistidas; aplica aparência e notifica o restante da IDE. */
export function usePreferences() {
  const [preferences, setPreferences] = useState<Preferences>(loadPreferences);
  const update = <K extends keyof Preferences>(key: K, value: Preferences[K]) =>
    setPreferences((current) => ({ ...current, [key]: value }));
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      // Sem armazenamento, a preferência vale somente nesta sessão.
    }
    applySavedAppearance();
    window.dispatchEvent(new CustomEvent('cactos-ide:preferences', { detail: preferences }));
  }, [preferences]);
  return { preferences, setPreferences, update };
}
