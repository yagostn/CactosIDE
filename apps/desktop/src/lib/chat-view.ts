import { useSyncExternalStore } from 'react';

/** Aparência da conversa (tamanho do texto e largura), igual em todas as abas e painéis. */
export type ChatWidth = 'comfortable' | 'wide' | 'full';
export type ChatView = { fontSize: number; width: ChatWidth };

export const DEFAULT_CHAT_VIEW: ChatView = { fontSize: 13, width: 'wide' };
export const CHAT_WIDTHS: Record<ChatWidth, { label: string; css: string }> = {
  comfortable: { label: 'Confortável', css: '760px' },
  wide: { label: 'Largo', css: '1120px' },
  full: { label: 'Total', css: '100%' },
};
const KEY = 'cactos-ide.chat-view.v1';
const EVENT = 'cactos-chat-view';
const clamp = (size: number) => Math.min(20, Math.max(11, Math.round(size)));

const raw = () => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };

export function readChatView(): ChatView {
  try {
    const value = JSON.parse(raw() || '{}') as Partial<ChatView>;
    return {
      fontSize: typeof value.fontSize === 'number' ? clamp(value.fontSize) : DEFAULT_CHAT_VIEW.fontSize,
      width: value.width && value.width in CHAT_WIDTHS ? value.width : DEFAULT_CHAT_VIEW.width,
    };
  } catch {
    return DEFAULT_CHAT_VIEW;
  }
}

export function updateChatView(patch: Partial<ChatView>): void {
  const next = { ...readChatView(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify({ ...next, fontSize: clamp(next.fontSize) })); } catch { /* preferência opcional */ }
  window.dispatchEvent(new Event(EVENT));
}

const subscribe = (callback: () => void) => {
  window.addEventListener(EVENT, callback);
  return () => window.removeEventListener(EVENT, callback);
};

export function useChatView(): ChatView {
  useSyncExternalStore(subscribe, raw);
  return readChatView();
}
