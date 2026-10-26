import { useEffect, useState } from 'react';
import { PREFERENCES_STORAGE_KEY, readStoredPreferences } from '../lib/preferences-storage';
import { Code2, Database, Keyboard, LayoutGrid, Palette, Terminal, X, Check } from 'lucide-react';

type Section = 'Aparência' | 'Canvas' | 'Editor' | 'Terminal' | 'Atalhos' | 'Dados';
type ThemeName = 'Obsidian' | 'Midnight' | 'Aurora' | 'Graphite' | 'Nord' | 'Solarized Dark' | 'Daylight' | 'Paper';
type AccentName = 'Indigo' | 'Blue' | 'Emerald' | 'Amber' | 'Violet' | 'Rose' | 'Monochrome';
type Preferences = {
  theme: ThemeName;
  accent: AccentName;
  density: 'comfortable' | 'compact' | 'minimal';
  followSystem: boolean;
  motion: boolean;
  snapToGrid: boolean;
  minimap: boolean;
  editorFont: string;
  editorFontSize: number;
  tabSize: number;
  wordWrap: boolean;
  ligatures: boolean;
  terminalFont: string;
  scrollback: number;
  language: 'pt-BR' | 'en';
};

const STORAGE_KEY = PREFERENCES_STORAGE_KEY;
const DEFAULTS: Preferences = {
  theme: 'Obsidian', accent: 'Emerald', density: 'compact', followSystem: false,
  motion: true, snapToGrid: true, minimap: true, editorFont: 'Geist Mono',
  editorFontSize: 12, tabSize: 2, wordWrap: true, ligatures: true,
  terminalFont: 'Geist Mono', scrollback: 5000,
  language: 'pt-BR',
};
const THEMES: Array<{ name: ThemeName; background: string; sidebar: string; surface: string; card: string; foreground: string }> = [
  { name: 'Obsidian', background: 'oklch(13% .004 265)', sidebar: 'oklch(16% .005 265)', surface: 'oklch(19.5% .007 260)', card: 'oklch(23% .008 260)', foreground: 'oklch(97% 0 0)' },
  { name: 'Midnight', background: 'oklch(15% .03 265)', sidebar: 'oklch(18% .035 265)', surface: 'oklch(21% .04 265)', card: 'oklch(25% .045 265)', foreground: 'oklch(96% .01 265)' },
  { name: 'Aurora', background: 'oklch(15% .01 170)', sidebar: 'oklch(18% .012 170)', surface: 'oklch(21% .015 170)', card: 'oklch(25% .018 170)', foreground: 'oklch(96% .01 160)' },
  { name: 'Graphite', background: 'oklch(20% 0 0)', sidebar: 'oklch(23% 0 0)', surface: 'oklch(26% 0 0)', card: 'oklch(29% 0 0)', foreground: 'oklch(95% 0 0)' },
  { name: 'Nord', background: 'oklch(27% .02 260)', sidebar: 'oklch(30% .025 260)', surface: 'oklch(33% .028 260)', card: 'oklch(36% .03 260)', foreground: 'oklch(93% .015 250)' },
  { name: 'Solarized Dark', background: 'oklch(27% .05 220)', sidebar: 'oklch(30% .05 220)', surface: 'oklch(33% .05 218)', card: 'oklch(36% .05 215)', foreground: 'oklch(92% .03 90)' },
  { name: 'Daylight', background: 'oklch(99.5% 0 0)', sidebar: 'oklch(97.5% .002 265)', surface: 'oklch(98.5% .001 265)', card: 'white', foreground: 'oklch(20% .01 265)' },
  { name: 'Paper', background: 'oklch(97% .008 85)', sidebar: 'oklch(94.5% .01 85)', surface: 'oklch(96% .008 85)', card: 'oklch(98.5% .006 85)', foreground: 'oklch(25% .015 60)' },
];
const ACCENTS: Array<{ name: AccentName; color: string }> = [
  { name: 'Indigo', color: 'oklch(58% .2 275)' }, { name: 'Blue', color: 'oklch(60% .17 250)' },
  { name: 'Emerald', color: 'oklch(60% .13 160)' }, { name: 'Amber', color: 'oklch(70% .15 70)' },
  { name: 'Violet', color: 'oklch(58% .2 300)' }, { name: 'Rose', color: 'oklch(60% .19 10)' },
  { name: 'Monochrome', color: 'var(--foreground)' },
];
const SECTION_ITEMS = [
  { name: 'Aparência' as Section, icon: Palette },
  { name: 'Canvas' as Section, icon: LayoutGrid },
  { name: 'Editor' as Section, icon: Code2 },
  { name: 'Terminal' as Section, icon: Terminal },
  { name: 'Atalhos' as Section, icon: Keyboard },
  { name: 'Dados' as Section, icon: Database },
];

function loadPreferences(): Preferences {
  try {
    const saved = readStoredPreferences();
    return saved ? { ...DEFAULTS, ...JSON.parse(saved) as Partial<Preferences> } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export function applySavedAppearance(): void {
  const preferences = loadPreferences();
  const root = document.documentElement;
  const theme = preferences.followSystem
    ? (window.matchMedia('(prefers-color-scheme: light)').matches ? THEMES[6] : THEMES[0])
    : THEMES.find((item) => item.name === preferences.theme) ?? THEMES[0];
  root.style.setProperty('--background', theme.background);
  root.style.setProperty('--sidebar', theme.sidebar);
  root.style.setProperty('--surface', theme.surface);
  root.style.setProperty('--card', theme.card);
  root.style.setProperty('--foreground', theme.foreground);
  const light = preferences.theme === 'Daylight' || preferences.theme === 'Paper';
  root.style.setProperty('--muted-foreground', light ? 'oklch(45% .01 265)' : 'oklch(71% .01 265)');
  root.style.setProperty('--faint', light ? 'oklch(58% .012 265)' : 'oklch(51% .012 265)');
  root.style.setProperty('--hover', light ? 'oklch(90% .006 265)' : 'oklch(27% .009 255)');
  root.style.setProperty('--border', light ? 'oklch(86% .006 265)' : 'oklch(30% .01 260)');
  const accent = preferences.accent === 'Monochrome' ? theme.foreground : ACCENTS.find((item) => item.name === preferences.accent)?.color ?? theme.foreground;
  root.style.setProperty('--primary', accent);
  root.style.setProperty('--primary-foreground', preferences.accent === 'Monochrome' ? theme.background : '#fff');
  root.dataset.density = preferences.density;
  root.dataset.motion = preferences.motion ? 'enabled' : 'reduced';
  root.dataset.minimap = preferences.minimap ? 'true' : 'false';
  root.dataset.theme = preferences.theme.toLowerCase().replaceAll(' ', '-');
  root.lang = preferences.language;
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [section, setSection] = useState<Section>('Aparência');
  const [preferences, setPreferences] = useState<Preferences>(loadPreferences);
  const update = <K extends keyof Preferences>(key: K, value: Preferences[K]) => setPreferences((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    applySavedAppearance();
    window.dispatchEvent(new CustomEvent('cactos-ide:preferences', { detail: preferences }));
  }, [preferences]);

  return (
    <div className="settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="settings-title" className="settings-dialog">
        <header className="settings-dialog-header">
          <div className="settings-dialog-heading">
            <div className="settings-dialog-icon"><Palette className="size-4" /></div>
            <div>
              <span className="settings-eyebrow">PREFERÊNCIAS</span>
              <h2 id="settings-title" className="settings-dialog-title">Configurações</h2>
              <p className="settings-dialog-subtitle">Personalize a aparência e o comportamento da Cactos IDE.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar configurações" className="settings-close"><X className="size-4" /></button>
        </header>
        <div className="settings-dialog-body">
          <nav aria-label="Seções de configuração" className="settings-dialog-nav">
            <span className="settings-nav-label">CONFIGURAÇÕES</span>
            {SECTION_ITEMS.map(({ name, icon: Icon }) => (
              <button key={name} type="button" onClick={() => setSection(name)} className={`settings-nav-button ${section === name ? 'active' : ''}`} aria-current={section === name ? 'page' : undefined}>
                <Icon className="size-3.5" />
                <span>{name}</span>
              </button>
            ))}
          </nav>
          <div className="settings-dialog-panel">
            {section === 'Aparência' && <AppearanceSettings preferences={preferences} update={update} />}
            {section === 'Canvas' && <div className="settings-panel-stack"><SwitchRow title="Snap to grid" checked={preferences.snapToGrid} onChange={(value) => update('snapToGrid', value)} /><SwitchRow title="Minimap" checked={preferences.minimap} onChange={(value) => update('minimap', value)} /><p className="settings-help">As alterações do canvas ficam salvas por workspace.</p></div>}
            {section === 'Editor' && <div className="settings-panel-stack">
              <SelectRow title="Fonte" value={preferences.editorFont} options={['Geist Mono', 'SF Mono', 'JetBrains Mono', 'Menlo']} onChange={(value) => update('editorFont', value)} />
              <SelectRow title="Tamanho da fonte" value={String(preferences.editorFontSize)} options={['11', '12', '13', '14', '15', '16']} onChange={(value) => update('editorFontSize', Number(value))} />
              <SelectRow title="Tab size" value={String(preferences.tabSize)} options={['2', '4', '8']} onChange={(value) => update('tabSize', Number(value))} />
              <SwitchRow title="Word wrap" checked={preferences.wordWrap} onChange={(value) => update('wordWrap', value)} />
              <SwitchRow title="Ligaduras" checked={preferences.ligatures} onChange={(value) => update('ligatures', value)} />
            </div>}
            {section === 'Terminal' && <div className="settings-panel-stack">
              <SelectRow title="Fonte" value={preferences.terminalFont} options={['Geist Mono', 'SF Mono', 'JetBrains Mono', 'Menlo']} onChange={(value) => update('terminalFont', value)} />
              <SelectRow title="Scrollback" value={String(preferences.scrollback)} options={['1000', '5000', '10000', '20000']} onChange={(value) => update('scrollback', Number(value))} />
            </div>}
            {section === 'Atalhos' && <div className="settings-shortcuts">{[['Buscar e executar', '⌘ K'], ['Salvar arquivo', '⌘ S'], ['Alternar Canvas', '⌘ 1'], ['Alternar Terminal', '⌘ 2'], ['Alternar Chat', '⌘ 3'], ['Enquadrar canvas', 'F']].map(([label, key]) => <div key={label} className="settings-shortcut-row"><span>{label}</span><kbd>{key}</kbd></div>)}</div>}
            {section === 'Dados' && <div className="settings-data"><p>Projetos, workspaces e sessões são armazenados pelo runtime local da IDE. As preferências visuais ficam neste dispositivo.</p><button type="button" onClick={() => setPreferences(DEFAULTS)} className="settings-reset-button">Restaurar preferências padrão</button></div>}
          </div>
        </div>
      </section>
    </div>
  );
}

function AppearanceSettings({ preferences, update }: { preferences: Preferences; update: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void }) {
  return <>
    <section className="settings-block">
      <div className="settings-block-header">
        <div><h3>Temas</h3><p>Escolha a base visual da sua área de trabalho.</p></div>
        <SwitchRow title="Seguir sistema" checked={preferences.followSystem} onChange={(value) => update('followSystem', value)} compact />
      </div>
      <div className="settings-theme-grid">
        {THEMES.map((theme) => (
          <button key={theme.name} type="button" aria-label={`Tema ${theme.name}`} onClick={() => update('theme', theme.name)} className={`settings-theme-card ${preferences.theme === theme.name ? 'active' : ''}`}>
            <div className="settings-theme-preview" style={{ background: theme.background }}><div className="settings-theme-sidebar" style={{ background: theme.sidebar }} /><div className="settings-theme-window" style={{ background: theme.card }}><div style={{ background: theme.foreground }} /><div style={{ background: theme.foreground }} /></div></div>
            <div className="settings-theme-name"><span>{theme.name}</span>{preferences.theme === theme.name && <Check className="size-3.5" />}</div>
          </button>
        ))}
      </div>
    </section>
    <div className="settings-setting-row"><div><div className="settings-setting-title">Cor de destaque</div><p className="settings-setting-description">Use uma cor para ações e estados importantes.</p></div><div className="settings-accent-list">{ACCENTS.map((accent) => <button key={accent.name} type="button" title={accent.name} aria-label={`Destaque ${accent.name}`} onClick={() => update('accent', accent.name)} className={`settings-accent ${preferences.accent === accent.name ? 'active' : ''}`} style={{ background: accent.color }}>{preferences.accent === accent.name && <Check className="size-3" />}</button>)}</div></div>
    <SelectRow title="Idioma" value={preferences.language} options={['pt-BR', 'en']} labels={['Português (BR)', 'English (parcial)']} onChange={(value) => update('language', value as Preferences['language'])} />
    <SelectRow title="Densidade" description="Mínima esconde barra de status e minimapa" value={preferences.density} options={['comfortable', 'compact', 'minimal']} labels={['Confortável', 'Compacta', 'Mínima']} onChange={(value) => update('density', value as Preferences['density'])} />
    <SwitchRow title="Animações" description="Indicadores de execução" checked={preferences.motion} onChange={(value) => update('motion', value)} />
  </>;
}

function SelectRow({ title, description, value, options, labels, onChange }: { title: string; description?: string; value: string; options: string[]; labels?: string[]; onChange: (value: string) => void }) {
  return <div className="settings-setting-row"><div><div className="settings-setting-title">{title}</div>{description && <p className="settings-setting-description">{description}</p>}</div><select aria-label={title} value={value} onChange={(event) => onChange(event.target.value)} className="settings-select">{options.map((option, index) => <option key={option} value={option}>{labels?.[index] ?? option}</option>)}</select></div>;
}

function SwitchRow({ title, description, checked, onChange, compact = false }: { title: string; description?: string; checked: boolean; onChange: (value: boolean) => void; compact?: boolean }) {
  return <div className={`settings-setting-row ${compact ? 'settings-setting-row-compact' : ''}`}><div><div className="settings-setting-title">{title}</div>{description && <p className="settings-setting-description">{description}</p>}</div><button type="button" role="switch" aria-label={title} aria-checked={checked} onClick={() => onChange(!checked)} className={`settings-switch ${checked ? 'active' : ''}`}><span /></button></div>;
}
