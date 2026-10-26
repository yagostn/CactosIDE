import { useEffect, useRef } from 'react';
import { Search } from 'lucide-react';
import { formatShortcut } from '../../lib/platform';

/** Campo de busca de configurações. Foca com ⌘F / Ctrl+F dentro da página. */
export function SettingsSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        ref.current?.focus();
        ref.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="cx-settings-search">
      <Search size={14} aria-hidden />
      <input ref={ref} type="search" value={value} aria-label="Pesquisar configurações" placeholder="Pesquisar configurações" onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape' && value) { event.stopPropagation(); onChange(''); } }} />
      <kbd>{formatShortcut('Mod', 'F')}</kbd>
    </div>
  );
}
