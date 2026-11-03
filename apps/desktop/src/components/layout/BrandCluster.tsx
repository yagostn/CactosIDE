import { PanelLeft } from 'lucide-react';
import { IconButton } from '../shared/IconButton';
import { formatShortcut } from '../../lib/platform';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

/** Wordmark oficial Cactos + botão de recolher/expandir a sidebar. */
export function BrandCluster({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <div data-tauri-drag-region className="cx-brand">
      <img
        data-tauri-drag-region
        src="/brand/logocactos.png"
        alt="Cactos IDE"
        className="cx-brand-wordmark"
        draggable={false}
      />
      <WorkspaceSwitcher />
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
