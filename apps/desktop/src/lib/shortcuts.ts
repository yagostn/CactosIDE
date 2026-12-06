import { desktopOs, formatShortcut, isMac, isModKey } from './platform';

export type ShortcutId =
  | 'command-palette'
  | 'quick-open'
  | 'toggle-sidebar'
  | 'toggle-right-panel'
  | 'open-settings'
  | 'reload-app'
  | 'new-terminal'
  | 'close-tab'
  | 'next-tab'
  | 'previous-tab'
  | 'select-tab'
  | 'right-files'
  | 'right-git'
  | 'right-processes'
  | 'global-terminal';

export type ShortcutGroup = 'Geral' | 'Abas' | 'Terminal' | 'Painel direito';

export type Shortcut = {
  id: ShortcutId;
  label: string;
  group: ShortcutGroup;
  /** 'Mod' = ⌘ no macOS e Ctrl nos demais. */
  keys: string[];
  keywords?: string;
};

export const SHORTCUTS: Shortcut[] = [
  { id: 'command-palette', label: 'Buscar e executar comandos', group: 'Geral', keys: ['Mod', 'K'], keywords: 'paleta command palette' },
  { id: 'quick-open', label: 'Abrir paleta de comandos', group: 'Geral', keys: ['Mod', 'P'] },
  { id: 'toggle-sidebar', label: 'Recolher/expandir sidebar', group: 'Geral', keys: ['Mod', 'B'] },
  { id: 'toggle-right-panel', label: 'Recolher/expandir painel direito', group: 'Geral', keys: ['Mod', 'Alt', 'B'] },
  { id: 'open-settings', label: 'Abrir configurações', group: 'Geral', keys: ['Mod', ','] },
  { id: 'reload-app', label: 'Recarregar o Cactos IDE', group: 'Geral', keys: ['Mod', 'Shift', 'R'], keywords: 'reiniciar atualizar janela recarregar' },
  { id: 'new-terminal', label: 'Novo terminal', group: 'Terminal', keys: ['Mod', 'T'] },
  { id: 'close-tab', label: 'Fechar aba ativa', group: 'Abas', keys: ['Mod', 'W'] },
  { id: 'next-tab', label: 'Próxima aba', group: 'Abas', keys: ['Ctrl', 'Tab'] },
  { id: 'previous-tab', label: 'Aba anterior', group: 'Abas', keys: ['Ctrl', 'Shift', 'Tab'] },
  { id: 'select-tab', label: 'Ir para a aba 1–9', group: 'Abas', keys: ['Mod', '1…9'] },
  { id: 'global-terminal', label: 'Terminal global', group: 'Terminal', keys: ['Mod', 'Shift', 'T'] },
  { id: 'right-files', label: 'Painel direito: Arquivos', group: 'Painel direito', keys: ['Mod', 'Shift', 'E'] },
  { id: 'right-git', label: 'Painel direito: Git', group: 'Painel direito', keys: ['Mod', 'Shift', 'G'] },
  { id: 'right-processes', label: 'Painel direito: Processos', group: 'Painel direito', keys: ['Mod', 'Shift', 'Y'] },
];

export const shortcutLabel = (shortcut: Shortcut): string =>
  shortcut.id === 'reload-app' ? (isMac ? '⌘ ⇧ R' : 'Win+Shift+R') : formatShortcut(...shortcut.keys);

type KeyEventLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;

/** Resolve qual atalho um evento de teclado aciona (ou null). */
export function resolveShortcut(event: KeyEventLike): ShortcutId | null {
  const key = event.key.toLowerCase();
  if (
    key === 'r' &&
    event.shiftKey &&
    !event.altKey &&
    !event.ctrlKey &&
    event.metaKey &&
    (isMac || desktopOs === 'windows')
  ) return 'reload-app';
  if (event.ctrlKey && !event.metaKey && key === 'tab') return event.shiftKey ? 'previous-tab' : 'next-tab';
  if (!isModKey(event)) return null;
  if (event.altKey) return key === 'b' || key === '∫' ? 'toggle-right-panel' : null;
  if (event.shiftKey) {
    if (key === 'e') return 'right-files';
    if (key === 'g') return 'right-git';
    if (key === 'y') return 'right-processes';
    if (key === 't') return 'global-terminal';
    return null;
  }
  if (key === 'k') return 'command-palette';
  if (key === 'p') return 'quick-open';
  if (key === 'b') return 'toggle-sidebar';
  if (key === ',') return 'open-settings';
  if (key === 't') return 'new-terminal';
  if (key === 'w') return 'close-tab';
  if (/^[1-9]$/.test(key)) return 'select-tab';
  return null;
}
