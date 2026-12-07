import { Circle, Minus, Plus, RotateCcw, Settings } from 'lucide-react';
import { CHAT_WIDTHS, DEFAULT_CHAT_VIEW, updateChatView, useChatView, type ChatWidth } from '../../lib/chat-view';
import { formatShortcut } from '../../lib/platform';
import { Menu, MenuItem, MenuSeparator } from '../shared/Menu';

export function ChatViewMenu() {
  const view = useChatView();
  const shortcut = (key: string) => <span className="chat-view-key">{formatShortcut('Mod', key)}</span>;
  return (
    <Menu
      label="Aparência do chat"
      align="end"
      width={290}
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" aria-label="Configurações do chat" title="Texto e largura" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><Settings size={15} aria-hidden /></button>
      )}
    >
      {() => (
        <>
          <div className="cx-menu-heading"><span>Tamanho do texto</span><span>{view.fontSize} px</span></div>
          <MenuItem icon={<Plus size={14} />} trailing={shortcut('=')} onSelect={() => updateChatView({ fontSize: view.fontSize + 1 })}>Aumentar tamanho da fonte</MenuItem>
          <MenuItem icon={<Minus size={14} />} trailing={shortcut('-')} onSelect={() => updateChatView({ fontSize: view.fontSize - 1 })}>Diminuir tamanho da fonte</MenuItem>
          <MenuItem icon={<RotateCcw size={14} />} trailing={shortcut('0')} disabled={view.fontSize === DEFAULT_CHAT_VIEW.fontSize} onSelect={() => updateChatView({ fontSize: DEFAULT_CHAT_VIEW.fontSize })}>Restaurar</MenuItem>
          <MenuSeparator />
          <div className="cx-menu-heading">Largura</div>
          {(Object.keys(CHAT_WIDTHS) as ChatWidth[]).map((width) => (
            <MenuItem key={width} icon={view.width === width ? <Circle size={8} fill="currentColor" /> : <span style={{ width: 8 }} />} onSelect={() => updateChatView({ width })}>
              {CHAT_WIDTHS[width].label}{view.width === width && <span className="sr-only"> (atual)</span>}
            </MenuItem>
          ))}
        </>
      )}
    </Menu>
  );
}
