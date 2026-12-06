import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Monitor, Server } from 'lucide-react';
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
    void listSshConnections().then((connections) => {
      setSshConnections(connections);
      setHostId((current) => current !== 'local' && !connections.some((connection) => connection.id === current) ? 'local' : current);
    }).catch(() => { setSshConnections([]); setHostId('local'); });
  }, []);
  useEffect(() => {
    // Indica "salvo" somente após uma alteração real; a persistência é feita em usePreferences.
    if (preferences === initialPreferences.current) return;
    setSavedAt(Date.now());
  }, [preferences]);
  useEffect(() => {
    if (savedAt === null) return;
    const timer = window.setTimeout(() => setSavedAt(null), 2000);
    return () => window.clearTimeout(timer);
  }, [savedAt]);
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
        {savedAt !== null && <div key={savedAt} className="cx-settings-save-toast" role="status" aria-live="polite"><span><Check size={13} /></span><strong>Configurações salvas</strong></div>}
        <TitlebarSegment region="center" className="cx-settings-topbar">
          {meta.scope === 'host' && !query.trim() ? (
            <div className="cx-settings-host">
              <div className="cx-settings-host-label"><span className="cx-settings-host-label-icon"><Server size={14} /></span><span><small>ESCOPO</small><strong>Host de configuração</strong></span></div>
              <label className="cx-settings-host-select-wrap" htmlFor="settings-host">
                <span className="cx-settings-host-kind" aria-hidden>{hostId === 'local' ? <Monitor size={16} /> : <Server size={16} />}</span>
                <select id="settings-host" className="cx-settings-host-select" value={hostId} onChange={(event) => setHostId(event.target.value)} aria-label="Selecionar computador ou host SSH">
                  <option value="local">Computador local</option>
                  {sshConnections.map((connection) => <option key={connection.id} value={connection.id}>SSH · {connection.name}</option>)}
                </select>
                <ChevronDown className="cx-settings-host-chevron" size={14} aria-hidden />
              </label>
              <span className="cx-settings-host-context" id="settings-host-context">
                <i aria-hidden />
                {hostId === 'local'
                  ? 'As alterações valem para este computador.'
                  : (() => { const connection = sshConnections.find((item) => item.id === hostId); return connection ? `${connection.username}@${connection.host}:${connection.port} · configurações deste host` : 'Configurações aplicadas ao host SSH selecionado.'; })()}
              </span>
            </div>
          ) : <span data-tauri-drag-region className="cx-spacer" />}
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
                <p className="cx-settings-subtitle">{meta.description} {category !== 'about' && <span className="cx-chip cx-chip--muted">{SCOPE_LABEL[meta.scope]}</span>}</p>
                <div className="cx-settings-card" data-layout={category === 'general' ? 'general' : category === 'terminal' ? 'terminal' : category === 'about' ? 'about' : category === 'agents' || category === 'editor' || category === 'accounts' || category === 'mcp' || category === 'media' || category === 'remote' ? 'sections' : 'rows'}>
                  {CATEGORY_RENDERERS[category]({ preferences, update, reset: () => setPreferences(DEFAULTS), hostId, sshConnections, projectPath, dirtyFileCount, onOpenTaskHub, onRunAgentLogin, onOpenAgent, onOpenSshTerminal, onSshProjectCreated, onNavigateCategory: setCategory })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
