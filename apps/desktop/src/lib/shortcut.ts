import { isMac } from './platform';

/**
 * Atalhos de teclado configuráveis, guardados como texto portável ("Mod+Shift+M"): `Mod` é ⌘ no macOS e Ctrl nos
 * demais. A tecla é identificada pela posição física (`event.code`), então não muda com o layout nem com o Option do Mac.
 */

export const DEFAULT_VOICE_SHORTCUT = 'Mod+Shift+M';
const MODIFIERS = ['Mod', 'Ctrl', 'Alt', 'Shift'] as const;
type Modifier = (typeof MODIFIERS)[number];
export type Shortcut = { mods: Modifier[]; key: string };

type KeyEventLike = Pick<KeyboardEvent, 'code' | 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;

/** Teclas aceitas como tecla principal: letras, dígitos, F1–F12 e algumas de edição. */
function keyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  return ['Space', 'Backquote', 'Period', 'Comma', 'Slash', 'Semicolon'].includes(code) ? code : null;
}

export function parseShortcut(value: string): Shortcut | null {
  const parts = value.split('+').map((part) => part.trim());
  if (parts.length < 2 || parts.length > 4 || parts.some((part) => !part)) return null;
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (!mods.every((mod): mod is Modifier => (MODIFIERS as readonly string[]).includes(mod)) || new Set(mods).size !== mods.length) return null;
  if (!keyFromCode(/^[A-Z]$/.test(key) ? `Key${key}` : /^[0-9]$/.test(key) ? `Digit${key}` : key)) return null;
  // Shift sozinho não é atalho: digitar com Shift não pode disparar a gravação.
  if (mods.every((mod) => mod === 'Shift')) return null;
  return { mods: MODIFIERS.filter((mod) => mods.includes(mod)), key };
}

/** O que o evento está pressionando agora (ou null se for só um modificador ou uma tecla não aceita). */
export function shortcutFromEvent(event: KeyEventLike): string | null {
  const key = keyFromCode(event.code);
  if (!key) return null;
  const mods: Modifier[] = [];
  if (isMac ? event.metaKey : event.ctrlKey) mods.push('Mod');
  if (isMac && event.ctrlKey) mods.push('Ctrl');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  if (!isMac && event.metaKey) return null; // a tecla Windows/Super é reservada pelo sistema
  if (mods.every((mod) => mod === 'Shift')) return null;
  return [...MODIFIERS.filter((mod) => mods.includes(mod)), key].join('+');
}

export function matchesShortcut(event: KeyEventLike, shortcut: string): boolean {
  return shortcutFromEvent(event) === (parseShortcut(shortcut) ? [...(parseShortcut(shortcut) as Shortcut).mods, (parseShortcut(shortcut) as Shortcut).key].join('+') : null);
}

/** A tecla principal do atalho (para saber quando soltar no modo "segurar para falar"). */
export function shortcutKeyCode(shortcut: string): string | null {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return null;
  return /^[A-Z]$/.test(parsed.key) ? `Key${parsed.key}` : /^[0-9]$/.test(parsed.key) ? `Digit${parsed.key}` : parsed.key;
}

export function formatShortcut(shortcut: string): string {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return '';
  const label: Record<Modifier, string> = isMac ? { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' } : { Mod: 'Ctrl', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift' };
  const key = { Space: 'Espaço', Backquote: '`', Period: '.', Comma: ',', Slash: '/', Semicolon: ';' }[parsed.key] ?? parsed.key;
  return [...parsed.mods.map((mod) => label[mod]), key].join(isMac ? ' ' : '+');
}

/** Atalhos que a Cactos ou o sistema já usam: recusados com o motivo. */
const RESERVED: Record<string, string> = {
  'Mod+C': 'copiar', 'Mod+V': 'colar', 'Mod+X': 'recortar', 'Mod+A': 'selecionar tudo', 'Mod+Z': 'desfazer', 'Mod+Q': 'sair do aplicativo', 'Mod+W': 'fechar a aba', 'Mod+T': 'nova aba',
  'Mod+S': 'salvar', 'Mod+F': 'buscar', 'Mod+P': 'paleta de comandos', 'Mod+K': 'paleta de comandos', 'Mod+R': 'recarregar', 'Mod+N': 'nova janela', 'Mod+Shift+P': 'paleta de comandos',
  'Ctrl+C': 'interromper o processo no terminal', 'Ctrl+D': 'encerrar o shell', 'Ctrl+Z': 'suspender o processo', 'Ctrl+L': 'limpar a tela',
};
export function reservedReason(shortcut: string): string | null {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return null;
  return RESERVED[[...parsed.mods, parsed.key].join('+')] ?? null;
}
