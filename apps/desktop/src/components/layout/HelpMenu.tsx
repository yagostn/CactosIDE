import { BookOpen, ExternalLink, Github, HelpCircle, Keyboard, MessageSquare, RefreshCw, RotateCcw, ScrollText } from 'lucide-react';
import { APP_LINKS, openAppLink } from '../../lib/app-links';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem, MenuSeparator } from '../shared/Menu';

type HelpMenuProps = {
  onOpenShortcuts: () => void;
  onCheckUpdates: () => void;
  onRestart: () => void;
};

/** Menu de ajuda: somente ações e links reais da Cactos IDE. */
export function HelpMenu({ onOpenShortcuts, onCheckUpdates, onRestart }: HelpMenuProps) {
  const external = <ExternalLink size={13} aria-hidden />;
  return (
    <Menu
      label="Ajuda"
      placement="top"
      align="end"
      width={252}
      trigger={({ open, toggle, ref, menuId }) => (
        <IconButton ref={ref} label="Ajuda e atalhos" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle} tooltipSide="top">
          <HelpCircle size={16} aria-hidden />
        </IconButton>
      )}
    >
      {(close) => {
        const run = (action: () => void) => () => {
          close();
          action();
        };
        return (
          <>
            <MenuItem icon={<Keyboard size={14} />} onSelect={run(onOpenShortcuts)}>Atalhos de teclado</MenuItem>
            <MenuSeparator />
            <MenuItem icon={<MessageSquare size={14} />} trailing={external} onSelect={run(() => void openAppLink(APP_LINKS.feedback))}>Enviar feedback</MenuItem>
            <MenuItem icon={<BookOpen size={14} />} trailing={external} onSelect={run(() => void openAppLink(APP_LINKS.documentation))}>Documentação</MenuItem>
            <MenuItem icon={<ScrollText size={14} />} trailing={external} onSelect={run(() => void openAppLink(APP_LINKS.changelog))}>Changelog</MenuItem>
            <MenuItem icon={<Github size={14} />} trailing={external} onSelect={run(() => void openAppLink(APP_LINKS.repository))}>GitHub</MenuItem>
            <MenuSeparator />
            <MenuItem icon={<RefreshCw size={14} />} onSelect={run(onCheckUpdates)}>Verificar atualizações</MenuItem>
            <MenuItem icon={<RotateCcw size={14} />} onSelect={run(onRestart)}>Reiniciar a Cactos IDE</MenuItem>
          </>
        );
      }}
    </Menu>
  );
}
