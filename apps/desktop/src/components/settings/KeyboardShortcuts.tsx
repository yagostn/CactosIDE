import { useMemo, useState } from 'react';
import { SHORTCUTS, shortcutLabel, type ShortcutGroup } from '../../lib/shortcuts';
import { desktopOs } from '../../lib/platform';

const GROUPS: ShortcutGroup[] = ['Geral', 'Abas', 'Painel direito', 'Terminal'];
const norm = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Lista pesquisável dos atalhos reais. Edição fica desativada: não há infraestrutura de keybindings nem detecção de conflitos. */
export function KeyboardShortcuts() {
  const [query, setQuery] = useState('');
  const visible = useMemo(() => SHORTCUTS.filter((shortcut) => !query.trim() || norm(`${shortcut.label} ${shortcut.keywords ?? ''} ${shortcutLabel(shortcut)}`).includes(norm(query.trim()))), [query]);
  const terminalKeys =
    desktopOs === 'macos'
      ? [['Copiar seleção', '⌘ C'], ['Colar', '⌘ V'], ['Interromper processo (SIGINT)', '⌃ C']]
      : [['Copiar seleção', 'Ctrl+Shift+C'], ['Colar', 'Ctrl+Shift+V'], ['Interromper processo (SIGINT)', 'Ctrl+C']];
  return (
    <div className="cx-shortcuts">
      <input className="cx-input" type="search" aria-label="Filtrar atalhos" placeholder="Filtrar atalhos…" value={query} onChange={(event) => setQuery(event.target.value)} />
      {GROUPS.map((group) => {
        const rows = visible.filter((shortcut) => shortcut.group === group);
        const extra = group === 'Terminal' && !query.trim() ? terminalKeys : [];
        if (rows.length === 0 && extra.length === 0) return null;
        return (
          <section key={group} aria-label={group}>
            <h3 className="cx-section-label">{group}</h3>
            {rows.map((shortcut) => (
              <div key={shortcut.id} className="cx-shortcut-row"><span>{shortcut.label}</span><kbd>{shortcutLabel(shortcut)}</kbd></div>
            ))}
            {extra.map(([label, keys]) => (
              <div key={label} className="cx-shortcut-row"><span>{label}</span><kbd>{keys}</kbd></div>
            ))}
          </section>
        );
      })}
      {visible.length === 0 && <p className="cx-hint" role="status">Nenhum atalho corresponde a “{query}”.</p>}
      <p className="cx-hint">A edição de atalhos ainda não está disponível: a Cactos não possui mapeamento configurável nem detecção de conflitos.</p>
    </div>
  );
}
