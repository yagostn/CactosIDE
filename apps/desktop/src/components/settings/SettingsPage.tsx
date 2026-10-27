import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project, SshConnection } from '@cactos-ide/shared-types';
import { listSshConnections } from '../../lib/runtime';
import { TitlebarSegment } from '../layout/TitlebarSegment';
import { EmptyState } from '../shared/EmptyState';
import { SCOPE_LABEL, SETTINGS_CATEGORIES, searchSettings, type SettingsCategoryId } from './catalog';
import { CATEGORY_RENDERERS } from './SettingsCategories';
import { SettingsSidebar } from './SettingsSidebar';
import { DEFAULTS, usePreferences } from './preferences';

type SettingsPageProps = {
  projectPath: string | null;
  dirtyFileCount: number;
  initialCategory?: SettingsCategoryId;
  onBack: () => void;
  onOpenTaskHub: () => void;
  onRunAgentLogin?: (agent: { id: string; name: string; path: string; args: readonly string[] }) => void;
  onOpenAgent?: (agent: { id: string; name: string; path: string }) => void;
  onOpenSshTerminal?: (connectionId: string) => void;
  onSshProjectCreated?: (project: Project) => void;
};

export function SettingsPage({ projectPath, dirtyFileCount, initialCategory = 'general', onBack, onOpenTaskHub, onRunAgentLogin, onOpenAgent, onOpenSshTerminal, onSshProjectCreated }: SettingsPageProps) {
  const [category, setCategory] = useState<SettingsCategoryId>(initialCategory);
  const [query, setQuery] = useState('');
  const [hostId, setHostId] = useState('local');
  const [sshConnections, setSshConnections] = useState<SshConnection[]>([]);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const { preferences, setPreferences, update } = usePreferences();
  const contentRef = useRef<HTMLDivElement>(null);
  const initialPreferences = useRef(preferences);

  const results = useMemo(() => searchSettings(query), [query]);
  const matching = query.trim() ? new Set(results.map((entry) => entry.category)) : null;
  const meta = SETTINGS_CATEGORIES.find((item) => item.id === category)!;

  useEffect(() => setCategory(initialCategory), [initialCategory]);
  useEffect(() => {
    void listSshConnections().then(setSshConnections).catch(() => setSshConnections([]));
  }, []);
  useEffect(() => {
    // Indica "salvo" somente após uma alteração real; a persistência é feita em usePreferences.
    if (preferences === initialPreferences.current) return;
    setSavedAt(Date.now());
  }, [preferences]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !query) onBack(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack, query]);
  useEffect(() => {
    if (!highlight) return;
    const node = contentRef.current?.querySelector<HTMLElement>(`[data-setting-id="${highlight}"]`);
    node?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    node?.setAttribute('data-flash', 'true');
    const timer = window.setTimeout(() => {
      node?.removeAttribute('data-flash');
      setHighlight(null);
    }, 1800);
    return () => {
      node?.removeAttribute('data-flash');
      window.clearTimeout(timer);
    };
  }, [highlight, category]);

  const openResult = (id: string, target: SettingsCategoryId) => {
    setCategory(target);
    setQuery('');
    setHighlight(id);
  };

  return (
    <div className="cx-settings">
      <SettingsSidebar active={category} query={query} onQuery={setQuery} matching={matching} onSelect={(id) => { setCategory(id); setQuery(''); }} onBack={onBack} />
      <div className="cx-settings-main">
        <TitlebarSegment region="center" className="cx-settings-topbar">
          {meta.scope === 'host' && !query.trim() ? (
            <div className="cx-settings-host">
              <label htmlFor="settings-host" className="cx-label">Host</label>
              <select id="settings-host" className="cx-select cx-select--inline" value={hostId} onChange={(event) => setHostId(event.target.value)}>
                <option value="local">Computador local</option>
                {sshConnections.map((connection) => <option key={connection.id} value={connection.id}>SSH · {connection.name}</option>)}
              </select>
              <span className="cx-hint">Agentes detectados, autenticação Git e diagnósticos abaixo são deste host.</span>
            </div>
          ) : <span data-tauri-drag-region className="cx-spacer" />}
          <span className="cx-saved" role="status" aria-live="polite">{savedAt ? 'Alterações salvas neste dispositivo' : ''}</span>
        </TitlebarSegment>
        <div className="cx-settings-scroll" ref={contentRef}>
          <div className="cx-settings-content">
            {query.trim() ? (
              <>
                <h1 className="cx-settings-title">Resultados</h1>
                <p className="cx-settings-subtitle">{results.length} configuraç{results.length === 1 ? 'ão' : 'ões'} para “{query.trim()}”.</p>
                {results.length === 0 ? <EmptyState title="Nada encontrado" description="Tente outra palavra, como terminal, tema ou atalho." /> : (
                  <ul className="cx-search-results">
                    {results.map((entry) => {
                      const owner = SETTINGS_CATEGORIES.find((item) => item.id === entry.category)!;
                      return (
                        <li key={entry.id}>
                          <button type="button" onClick={() => openResult(entry.id, entry.category)}>
                            <strong>{entry.title}</strong>
                            <span>{owner.label} · {SCOPE_LABEL[owner.scope]}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            ) : (
              <>
                <h1 className="cx-settings-title">{meta.title}</h1>
                <p className="cx-settings-subtitle">{meta.description} <span className="cx-chip cx-chip--muted">{SCOPE_LABEL[meta.scope]}</span></p>
                <div className="cx-settings-card" data-layout={category === 'agents' || category === 'editor' || category === 'accounts' || category === 'mcp' || category === 'media' || category === 'remote' ? 'sections' : 'rows'}>
                  {CATEGORY_RENDERERS[category]({ preferences, update, reset: () => setPreferences(DEFAULTS), hostId, sshConnections, projectPath, dirtyFileCount, onOpenTaskHub, onRunAgentLogin, onOpenAgent, onOpenSshTerminal, onSshProjectCreated })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
