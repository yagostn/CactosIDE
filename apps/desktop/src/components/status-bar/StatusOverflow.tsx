import { Check, MoreHorizontal } from 'lucide-react';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../shared/Menu';
import { STATUS_ITEM_LABELS, type StatusItemId, type StatusPrefs } from './status-prefs';

type Props = {
  hidden: Array<{ id: string; label: string; onSelect?: () => void }>;
  prefs: StatusPrefs;
  onToggle: (id: StatusItemId) => void;
};

/** Menu "Mais": itens que não cabem na largura atual e a escolha dos itens visíveis. */
export function StatusOverflow({ hidden, prefs, onToggle }: Props) {
  return (
    <Menu
      label="Mais itens da barra de status"
      placement="top"
      align="end"
      width={280}
      trigger={({ open, toggle, ref, menuId }) => (
        <button ref={ref} type="button" className="cx-status-item cx-status-more" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={hidden.length ? `Mais (${hidden.length} ocultos)` : 'Personalizar barra de status'} title="Mais e personalizar" onClick={toggle}>
          <MoreHorizontal size={14} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <>
          {hidden.length > 0 && (
            <>
              <MenuLabel>Não cabem na largura</MenuLabel>
              {hidden.map((item) => <MenuItem key={item.id} onSelect={() => { close(); item.onSelect?.(); }}>{item.label}</MenuItem>)}
              <MenuSeparator />
            </>
          )}
          <MenuLabel>Itens visíveis</MenuLabel>
          {(Object.keys(STATUS_ITEM_LABELS) as StatusItemId[]).filter((id) => id !== 'agents').map((id) => (
            <MenuItem key={id} role="menuitemcheckbox" checked={prefs[id]} trailing={prefs[id] ? <Check size={13} /> : null} onSelect={() => onToggle(id)}>{STATUS_ITEM_LABELS[id]}</MenuItem>
          ))}
        </>
      )}
    </Menu>
  );
}
