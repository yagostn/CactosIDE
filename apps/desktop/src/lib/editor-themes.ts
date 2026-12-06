import type { TokenKind } from '../startup/shared/code-tokens';

/**
 * Temas do editor de código (Monaco), independentes do tema da IDE. "auto" segue a IDE (VS Dark/Light, como antes).
 * Cada tema é uma paleta pequena; o Monaco recebe as regras de token e as cores do editor geradas dela.
 */
export type EditorPalette = { background: string; foreground: string; comment: string; string: string; keyword: string; number: string; function: string; type: string };
export type EditorThemeDef = { id: string; name: string; kind: 'dark' | 'light'; palette: EditorPalette };

export const EDITOR_THEMES: readonly EditorThemeDef[] = [
  { id: 'vs-dark', name: 'VS Code Escuro', kind: 'dark', palette: { background: '#1e1e1e', foreground: '#d4d4d4', comment: '#6a9955', string: '#ce9178', keyword: '#569cd6', number: '#b5cea8', function: '#dcdcaa', type: '#4ec9b0' } },
  { id: 'vs', name: 'VS Code Claro', kind: 'light', palette: { background: '#ffffff', foreground: '#1f1f1f', comment: '#008000', string: '#a31515', keyword: '#0000ff', number: '#098658', function: '#795e26', type: '#267f99' } },
  { id: 'cactos-black', name: 'Cactos Preto', kind: 'dark', palette: { background: '#000000', foreground: '#eeeeee', comment: '#5c6370', string: '#c3e88d', keyword: '#82aaff', number: '#f78c6c', function: '#ffcb6b', type: '#89ddff' } },
  { id: 'dracula', name: 'Dracula', kind: 'dark', palette: { background: '#282a36', foreground: '#f8f8f2', comment: '#6272a4', string: '#f1fa8c', keyword: '#ff79c6', number: '#bd93f9', function: '#50fa7b', type: '#8be9fd' } },
  { id: 'one-dark', name: 'One Dark', kind: 'dark', palette: { background: '#282c34', foreground: '#abb2bf', comment: '#5c6370', string: '#98c379', keyword: '#c678dd', number: '#d19a66', function: '#61afef', type: '#e5c07b' } },
  { id: 'github-dark', name: 'GitHub Escuro', kind: 'dark', palette: { background: '#0d1117', foreground: '#c9d1d9', comment: '#8b949e', string: '#a5d6ff', keyword: '#ff7b72', number: '#79c0ff', function: '#d2a8ff', type: '#ffa657' } },
  { id: 'github-light', name: 'GitHub Claro', kind: 'light', palette: { background: '#ffffff', foreground: '#24292f', comment: '#6e7781', string: '#0a3069', keyword: '#cf222e', number: '#0550ae', function: '#8250df', type: '#953800' } },
  { id: 'tokyo-night', name: 'Tokyo Night', kind: 'dark', palette: { background: '#1a1b26', foreground: '#a9b1d6', comment: '#565f89', string: '#9ece6a', keyword: '#bb9af7', number: '#ff9e64', function: '#7aa2f7', type: '#2ac3de' } },
  { id: 'catppuccin', name: 'Catppuccin Mocha', kind: 'dark', palette: { background: '#1e1e2e', foreground: '#cdd6f4', comment: '#6c7086', string: '#a6e3a1', keyword: '#cba6f7', number: '#fab387', function: '#89b4fa', type: '#f9e2af' } },
  { id: 'nord', name: 'Nord', kind: 'dark', palette: { background: '#2e3440', foreground: '#d8dee9', comment: '#616e88', string: '#a3be8c', keyword: '#81a1c1', number: '#b48ead', function: '#88c0d0', type: '#8fbcbb' } },
  { id: 'monokai', name: 'Monokai', kind: 'dark', palette: { background: '#272822', foreground: '#f8f8f2', comment: '#75715e', string: '#e6db74', keyword: '#f92672', number: '#ae81ff', function: '#a6e22e', type: '#66d9ef' } },
  { id: 'solarized-dark', name: 'Solarized Escuro', kind: 'dark', palette: { background: '#002b36', foreground: '#839496', comment: '#586e75', string: '#2aa198', keyword: '#859900', number: '#d33682', function: '#268bd2', type: '#b58900' } },
  { id: 'solarized-light', name: 'Solarized Claro', kind: 'light', palette: { background: '#fdf6e3', foreground: '#657b83', comment: '#93a1a1', string: '#2aa198', keyword: '#859900', number: '#d33682', function: '#268bd2', type: '#b58900' } },
  { id: 'gruvbox-dark', name: 'Gruvbox Escuro', kind: 'dark', palette: { background: '#282828', foreground: '#ebdbb2', comment: '#928374', string: '#b8bb26', keyword: '#fb4934', number: '#d3869b', function: '#fabd2f', type: '#8ec07c' } },
  { id: 'gruvbox-light', name: 'Gruvbox Claro', kind: 'light', palette: { background: '#fbf1c7', foreground: '#3c3836', comment: '#928374', string: '#79740e', keyword: '#9d0006', number: '#8f3f71', function: '#b57614', type: '#427b58' } },
  { id: 'ayu-dark', name: 'Ayu Dark', kind: 'dark', palette: { background: '#0b0e14', foreground: '#bfbdb6', comment: '#5c6773', string: '#aad94c', keyword: '#ff8f40', number: '#d2a6ff', function: '#ffb454', type: '#59c2ff' } },
  { id: 'palenight', name: 'Palenight', kind: 'dark', palette: { background: '#292d3e', foreground: '#a6accd', comment: '#676e95', string: '#c3e88d', keyword: '#c792ea', number: '#f78c6c', function: '#82aaff', type: '#ffcb6b' } },
  { id: 'night-owl', name: 'Night Owl', kind: 'dark', palette: { background: '#011627', foreground: '#d6deeb', comment: '#637777', string: '#ecc48d', keyword: '#c792ea', number: '#f78c6c', function: '#82aaff', type: '#ffcb8b' } },
  { id: 'rose-pine', name: 'Rosé Pine', kind: 'dark', palette: { background: '#191724', foreground: '#e0def4', comment: '#6e6a86', string: '#f6c177', keyword: '#c4a7e7', number: '#ebbcba', function: '#31748f', type: '#9ccfd8' } },
];

export type EditorThemeChoice = 'auto' | string;
export const isEditorThemeId = (value: unknown): value is string => typeof value === 'string' && EDITOR_THEMES.some((theme) => theme.id === value);
export const normalizeEditorTheme = (value: unknown): EditorThemeChoice => (value === 'auto' || isEditorThemeId(value) ? (value as EditorThemeChoice) : 'auto');

/** Nome do tema no Monaco. VS Code Escuro/Claro usam os temas nativos; os demais são registrados por `registerEditorThemes`. */
const IDE_THEME_MATCH: Record<string, string> = {
  // O tema "Dark" da interface usa preto puro; para o editor automático,
  // mantenha a família escura sem deixar a área de código como um bloco preto.
  dark: 'vs-dark', obsidian: 'github-dark', midnight: 'tokyo-night', aurora: 'ayu-dark', graphite: 'one-dark',
  dracula: 'dracula', 'one-dark': 'one-dark', 'github-dark': 'github-dark', 'github-light': 'github-light',
  'tokyo-night': 'tokyo-night', 'catppuccin-mocha': 'catppuccin', nord: 'nord',
  'solarized-dark': 'solarized-dark', 'monokai-pro': 'monokai', daylight: 'vs', paper: 'solarized-light',
};

/** Retorna o tema de código que melhor acompanha o tema visual atual da IDE. */
export function editorThemeForIde(ideIsLight: boolean, ideTheme?: string): string {
  const matched = ideTheme ? IDE_THEME_MATCH[ideTheme.toLowerCase().replaceAll(' ', '-')] : undefined;
  return matched ?? (ideIsLight ? 'vs' : 'vs-dark');
}

export function monacoThemeName(choice: EditorThemeChoice, ideIsLight: boolean, ideTheme?: string): string {
  if (choice === 'auto') {
    const matched = editorThemeForIde(ideIsLight, ideTheme);
    return matched === 'vs' || matched === 'vs-dark' ? matched : `cactos-${matched}`;
  }
  return choice === 'vs' || choice === 'vs-dark' ? choice : `cactos-${choice}`;
}

/** Paleta efetiva (para a prévia), com "auto" seguindo a IDE. */
export function effectivePalette(choice: EditorThemeChoice, ideIsLight: boolean, ideTheme?: string): EditorThemeDef {
  const id = choice === 'auto' ? editorThemeForIde(ideIsLight, ideTheme) : choice;
  return EDITOR_THEMES.find((theme) => theme.id === id) ?? EDITOR_THEMES[0];
}

const hex = (color: string) => color.replace('#', '');
const alpha = (color: string, value: string) => `${color}${value}`;

type MonacoLike = { editor: { defineTheme: (name: string, data: unknown) => void } };

/** Registra os temas personalizados (idempotente). */
export function registerEditorThemes(monaco: MonacoLike): void {
  for (const theme of EDITOR_THEMES) {
    if (theme.id === 'vs' || theme.id === 'vs-dark') continue;
    const p = theme.palette;
    monaco.editor.defineTheme(`cactos-${theme.id}`, {
      base: theme.kind === 'dark' ? 'vs-dark' : 'vs',
      inherit: true,
      rules: [
        { token: '', foreground: hex(p.foreground) },
        { token: 'comment', foreground: hex(p.comment), fontStyle: 'italic' },
        { token: 'string', foreground: hex(p.string) },
        { token: 'string.escape', foreground: hex(p.number) },
        { token: 'regexp', foreground: hex(p.string) },
        { token: 'keyword', foreground: hex(p.keyword) },
        { token: 'keyword.json', foreground: hex(p.keyword) },
        { token: 'number', foreground: hex(p.number) },
        { token: 'number.float', foreground: hex(p.number) },
        { token: 'type', foreground: hex(p.type) },
        { token: 'type.identifier', foreground: hex(p.type) },
        { token: 'tag', foreground: hex(p.keyword) },
        { token: 'attribute.name', foreground: hex(p.function) },
        { token: 'attribute.value', foreground: hex(p.string) },
        { token: 'string.key.json', foreground: hex(p.function) },
        { token: 'string.value.json', foreground: hex(p.string) },
        { token: 'delimiter', foreground: hex(p.foreground) },
        { token: 'variable', foreground: hex(p.foreground) },
        { token: 'function', foreground: hex(p.function) },
      ],
      colors: {
        'editor.background': p.background,
        'editor.foreground': p.foreground,
        'editorLineNumber.foreground': alpha(p.comment, 'cc'),
        'editorLineNumber.activeForeground': p.foreground,
        'editor.selectionBackground': alpha(p.keyword, '40'),
        'editor.inactiveSelectionBackground': alpha(p.keyword, '24'),
        'editor.lineHighlightBackground': alpha(p.foreground, '10'),
        'editorCursor.foreground': p.function,
        'editorIndentGuide.background1': alpha(p.comment, '40'),
        'editorWhitespace.foreground': alpha(p.comment, '50'),
        'editorWidget.background': p.background,
        'editorSuggestWidget.background': p.background,
      },
    });
  }
}

/** Cor de cada categoria de token da prévia para um tema. */
export const tokenColors = (palette: EditorPalette): Record<TokenKind, string> => ({ comment: palette.comment, string: palette.string, keyword: palette.keyword, number: palette.number, function: palette.function, plain: palette.foreground });
