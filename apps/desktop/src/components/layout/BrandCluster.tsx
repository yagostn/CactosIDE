import { PanelLeft } from 'lucide-react';
import { IconButton } from '../shared/IconButton';
import { formatShortcut } from '../../lib/platform';

/** Logo original Cactos + nome + botão de recolher/expandir a sidebar. */
export function BrandCluster({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <div data-tauri-drag-region className="cx-brand">
      <img
        data-tauri-drag-region
        src="/brand/cactos-mark-green.png"
        alt=""
        aria-hidden
        className="cx-brand-mark"
        draggable={false}
      />
      <span data-tauri-drag-region className="cx-brand-name">
        Cactos IDE
      </span>
      <IconButton
        label={collapsed ? 'Expandir sidebar' : 'Recolher sidebar'}
        shortcut={formatShortcut('Mod', 'B')}
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        <PanelLeft size={16} aria-hidden />
      </IconButton>
    </div>
  );
}
