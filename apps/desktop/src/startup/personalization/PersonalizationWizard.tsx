import { useMemo } from 'react';
import { ACCENTS, THEMES, usePreferences, type Preferences, type ThemeName } from '../../components/settings/preferences';
import { effectivePalette } from '../../lib/editor-themes';
import { detectInstalledMonospace } from '../../lib/installed-fonts';
import { CodePreview } from '../shared/CodePreview';
import { Row, Segmented, Select, Stepper, Toggle, type SelectOption } from '../shared/controls';
import { EditorThemeGallery } from './EditorThemeGallery';

/** "Personalização" = Aparência e editor + Terminal. Este arquivo concentra a etapa de aparência e o editor. */

type Update = <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
export type ThemeMode = 'dark' | 'light' | 'system';

export const themeModeOf = (preferences: Pick<Preferences, 'followSystem' | 'theme'>): ThemeMode =>
  preferences.followSystem ? 'system' : preferences.theme === 'Daylight' || preferences.theme === 'Paper' || preferences.theme === 'GitHub Light' ? 'light' : 'dark';

export function applyThemeMode(mode: ThemeMode, update: Update): void {
  update('followSystem', mode === 'system');
  if (mode !== 'system') update('theme', (mode === 'light' ? 'Daylight' : 'Dark') satisfies ThemeName);
}

/** Fontes que o editor e o terminal realmente aplicam (as demais caem no fallback Geist Mono). */
export const MONO_FONTS = ['Geist Mono', 'SF Mono', 'JetBrains Mono', 'Menlo'] as const;

/** `Geist Mono` vai dentro do app; as demais só valem se estiverem instaladas, senão o fallback é explicado. */
export function fontOptions(installed: readonly string[] = detectInstalledMonospace()): Array<SelectOption<string>> {
  return MONO_FONTS.map((name) => ({
    value: name,
    label: name,
    hint: name === 'Geist Mono' ? 'incluída no app' : installed.includes(name) ? 'instalada' : 'não instalada · usa Geist Mono',
    style: { fontFamily: `"${name}", "Geist Mono", monospace` },
  }));
}

export function AppearanceEditorStep() {
  const { preferences, update } = usePreferences();
  const fonts = useMemo(() => fontOptions(), []);
  const mode = themeModeOf(preferences);
  const light = mode === 'light';
  const ideTheme = preferences.followSystem ? (light ? 'daylight' : 'dark') : preferences.theme.toLowerCase().replaceAll(' ', '-');
  const palette = effectivePalette(preferences.editorTheme, light, ideTheme).palette;
  const accent = ACCENTS.find((item) => item.name === 'Emerald')?.color ?? 'var(--primary)';
  return (
    <div className="fr-stack-col">
      <section className="fr-surface" aria-label="Aparência">
        <h2 className="fr-h2">Aparência da interface</h2>
        <Row label="Modo"><Segmented<ThemeMode> label="Modo do tema" value={mode} options={[{ value: 'dark', label: 'Escuro' }, { value: 'light', label: 'Claro' }, { value: 'system', label: 'Sistema' }]} onChange={(value) => applyThemeMode(value, update)} /></Row>
        <div className="fr-themes" role="radiogroup" aria-label="Tema da interface">
          {THEMES.map((theme) => (
            <button key={theme.name} type="button" role="radio" aria-checked={!preferences.followSystem && preferences.theme === theme.name} aria-label={`Tema ${theme.name}`} className="fr-theme" onClick={() => { update('followSystem', false); update('theme', theme.name); }}>
              <i style={{ background: theme.background }}><b style={{ background: theme.sidebar }} /><u style={{ background: theme.foreground }} /><s style={{ background: accent }} /></i>
              <span>{theme.name}</span>
            </button>
          ))}
        </div>
        <Row label="Densidade" hint="Espaçamento da interface"><Segmented<'compact' | 'comfortable'> label="Densidade" value={preferences.density === 'comfortable' ? 'comfortable' : 'compact'} options={[{ value: 'compact', label: 'Compacta' }, { value: 'comfortable', label: 'Confortável' }]} onChange={(value) => update('density', value)} /></Row>
      </section>

      <section className="fr-surface" aria-label="Editor">
        <h2 className="fr-h2">Editor de código</h2>
        <EditorThemeGallery choice={preferences.editorTheme} light={light} ideTheme={ideTheme} onChange={(value) => update('editorTheme', value)} />
        <div className="fr-split">
          <div className="fr-controls">
            <Row label="Fonte" hint="Aplicada ao Monaco"><Select label="Fonte do editor" value={preferences.editorFont} options={fonts} onChange={(value) => update('editorFont', value)} /></Row>
            <Row label="Tamanho"><Stepper label="Tamanho da fonte do editor" value={preferences.editorFontSize} min={10} max={24} format={(value) => `${value} px`} onChange={(value) => update('editorFontSize', value)} /></Row>
            <Row label="Altura da linha"><Stepper label="Altura da linha do editor" value={preferences.editorLineHeight} min={1} max={2} step={0.1} format={(value) => value.toFixed(1)} onChange={(value) => update('editorLineHeight', value)} /></Row>
            <Row label="Tabulação"><Segmented<number> label="Tamanho da tabulação" value={preferences.tabSize} options={[{ value: 2, label: '2' }, { value: 4, label: '4' }, { value: 8, label: '8' }]} onChange={(value) => update('tabSize', value)} /></Row>
            <Toggle label="Quebra de linha" description="Linhas longas continuam na linha seguinte." checked={preferences.wordWrap} onChange={(value) => update('wordWrap', value)} />
            <Toggle label="Ligaduras" description="Só têm efeito em fontes que as suportam." checked={preferences.ligatures} onChange={(value) => update('ligatures', value)} />
            <Toggle label="Minimapa" description="Visão geral do arquivo na lateral do editor." checked={preferences.minimap} onChange={(value) => update('minimap', value)} />
          </div>
          <CodePreview preferences={preferences} light={light} themePalette={palette} />
        </div>
      </section>
    </div>
  );
}
