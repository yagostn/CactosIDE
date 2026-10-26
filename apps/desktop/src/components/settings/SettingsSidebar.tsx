import { ArrowLeft } from 'lucide-react';
import { SETTINGS_CATEGORIES, type SettingsCategoryId } from './catalog';
import { TitlebarSegment } from '../layout/TitlebarSegment';
import { SettingsSearch } from './SettingsSearch';

type SettingsSidebarProps = {
  active: SettingsCategoryId;
  query: string;
  onQuery: (query: string) => void;
  /** Categorias com resultado para a busca atual; null = sem busca. */
  matching: Set<SettingsCategoryId> | null;
  onSelect: (id: SettingsCategoryId) => void;
  onBack: () => void;
};

const GROUPS = ['Aplicativo', 'Capacidades de IA', 'Fluxos de trabalho', 'Sistema'] as const;

export function SettingsSidebar({ active, query, onQuery, matching, onSelect, onBack }: SettingsSidebarProps) {
  return (
    <aside className="cx-settings-sidebar">
      <TitlebarSegment region="sidebar" reserveTrafficLights>
        <button type="button" className="cx-back" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden /> Voltar ao app
        </button>
      </TitlebarSegment>
      <SettingsSearch value={query} onChange={onQuery} />
      <nav aria-label="Categorias de configuração" className="cx-settings-nav">
        {GROUPS.map((group) => {
          const items = SETTINGS_CATEGORIES.filter((category) => category.group === group && (!matching || matching.has(category.id)));
          if (items.length === 0) return null;
          return (
            <div key={group} className="cx-settings-group">
              <div className="cx-section-label">{group}</div>
              {items.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" className="cx-settings-nav-item" data-active={active === id || undefined} aria-current={active === id ? 'page' : undefined} onClick={() => onSelect(id)}>
                  <Icon size={15} aria-hidden /> <span className="cx-truncate">{label}</span>
                </button>
              ))}
            </div>
          );
        })}
        {matching && matching.size === 0 && <p className="cx-hint cx-pad" role="status">Nenhuma configuração encontrada.</p>}
      </nav>
    </aside>
  );
}
