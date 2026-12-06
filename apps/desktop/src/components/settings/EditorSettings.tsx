import { useMemo } from 'react';
import { Check } from 'lucide-react';
import { EDITOR_THEMES, effectivePalette, tokenColors, type EditorThemeDef } from '../../lib/editor-themes';
import { detectInstalledMonospace } from '../../lib/installed-fonts';
import { CodePreview } from '../../startup/shared/CodePreview';
import { SegmentedControl, Switch } from '../ui/Controls';
import type { Preferences } from './preferences';

type Props = { preferences: Preferences; update: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void };

const FONTS = ['Geist Mono', 'SF Mono', 'JetBrains Mono', 'Menlo'];
const SIZES = ['11', '12', '13', '14', '15', '16'];
const LINE_HEIGHTS = [{ id: '1.35', label: '1.35' }, { id: '1.5', label: '1.5' }, { id: '1.65', label: '1.65' }];
/** Mini amostra de código nas cores do tema (3 linhas), como nos cartões de tema do Orca/VS Code. */
function ThemeSample({ theme }: { theme: Pick<EditorThemeDef, 'palette'> }) {
  const colors = tokenColors(theme.palette);
  return (
    <span className="ed-sample" aria-hidden style={{ background: theme.palette.background, color: colors.plain }}>
      <span><i style={{ color: colors.comment }}>// olá</i></span>
      <span><i style={{ color: colors.keyword }}>const</i> <i style={{ color: colors.function }}>soma</i> = <i style={{ color: colors.number }}>42</i></span>
      <span><i style={{ color: colors.keyword }}>return</i> <i style={{ color: colors.string }}>'ok'</i></span>
    </span>
  );
}

/** Configurações → Editor no padrão da IDE: tema do código com prévia, fonte e comportamento. */
export function EditorSettings({ preferences, update }: Props) {
  const activeTheme = document.documentElement.dataset.theme ?? preferences.theme.toLowerCase().replaceAll(' ', '-');
  const light = activeTheme === 'daylight' || activeTheme === 'paper' || activeTheme === 'github-light';
  const palette = effectivePalette(preferences.editorTheme, light, activeTheme);
  const installed = useMemo(() => new Set(detectInstalledMonospace()), []);
  const fontOptions = [...new Set([preferences.editorFont, ...FONTS])];
  const autoPalette = effectivePalette('auto', light, activeTheme);

  return (
    <div className="ag-center">
      <section className="ag-section ed-first" aria-labelledby="ed-theme" data-setting-id="editor-theme">
        <h3 id="ed-theme">Tema do código</h3>
        <p className="ag-muted">Escolha uma paleta de código ou deixe “Automático” combinar as cores com o tema atual da IDE.</p>
        <div className="ed-themes" role="radiogroup" aria-label="Tema do código">
          <button type="button" role="radio" aria-checked={preferences.editorTheme === 'auto'} className="ed-theme" onClick={() => update('editorTheme', 'auto')}>
            <ThemeSample theme={autoPalette} />
            <span className="ed-theme-name">Automático <small>segue a IDE</small></span>
            {preferences.editorTheme === 'auto' && <Check size={14} className="ed-check" aria-hidden />}
          </button>
          {EDITOR_THEMES.map((theme) => (
            <button key={theme.id} type="button" role="radio" aria-checked={preferences.editorTheme === theme.id} className="ed-theme" onClick={() => update('editorTheme', theme.id)}>
              <ThemeSample theme={theme} />
              <span className="ed-theme-name">{theme.name} <small>{theme.kind === 'dark' ? 'escuro' : 'claro'}</small></span>
              {preferences.editorTheme === theme.id && <Check size={14} className="ed-check" aria-hidden />}
            </button>
          ))}
        </div>
      </section>

      <section className="ag-section" aria-labelledby="ed-preview">
        <h3 id="ed-preview">Prévia</h3>
        <CodePreview preferences={preferences} light={light} themePalette={palette.palette} />
      </section>

      <section className="ag-section" aria-labelledby="ed-text">
        <h3 id="ed-text">Texto</h3>
        <div className="ed-rows">
          <label className="ed-row" data-setting-id="editor-font">
            <span className="ed-row-copy"><strong>Fonte</strong><small>Fonte monoespaçada do editor.</small></span>
            <select aria-label="Fonte" value={preferences.editorFont} onChange={(event) => update('editorFont', event.target.value)}>
              {fontOptions.map((font) => <option key={font} value={font}>{font}{installed.size > 0 && !installed.has(font) && font !== 'Geist Mono' ? ' (não encontrada)' : ''}</option>)}
            </select>
          </label>
          <div className="ed-row" data-setting-id="editor-size">
            <span className="ed-row-copy"><strong>Tamanho da fonte</strong><small>Em pixels.</small></span>
            <SegmentedControl label="Tamanho da fonte" value={String(preferences.editorFontSize)} onChange={(value) => update('editorFontSize', Number(value))} options={SIZES.map((size) => ({ id: size, label: size }))} />
          </div>
          <div className="ed-row" data-setting-id="editor-line-height">
            <span className="ed-row-copy"><strong>Altura da linha</strong><small>Espaçamento vertical proporcional à fonte.</small></span>
            <SegmentedControl label="Altura da linha" value={String(preferences.editorLineHeight)} onChange={(value) => update('editorLineHeight', Number(value))} options={LINE_HEIGHTS} />
          </div>
          <div className="ed-row" data-setting-id="tab-size">
            <span className="ed-row-copy"><strong>Tamanho da tabulação</strong><small>Espaços por nível de indentação.</small></span>
            <SegmentedControl label="Tamanho da tabulação" value={String(preferences.tabSize)} onChange={(value) => update('tabSize', Number(value))} options={['2', '4', '8'].map((size) => ({ id: size, label: size }))} />
          </div>
        </div>
      </section>

      <section className="ag-section" aria-labelledby="ed-behavior">
        <h3 id="ed-behavior">Comportamento</h3>
        <div className="ed-rows">
          <div className="ed-row" data-setting-id="word-wrap">
            <span className="ed-row-copy"><strong>Quebra de linha</strong><small>Quebra linhas longas em vez de rolar na horizontal.</small></span>
            <Switch checked={preferences.wordWrap} onChange={(value) => update('wordWrap', value)} label="Quebra de linha" />
          </div>
          <div className="ed-row" data-setting-id="ligatures">
            <span className="ed-row-copy"><strong>Ligaduras</strong><small>Combina sequências como <code>=&gt;</code> e <code>!==</code>; só em fontes que as suportam.</small></span>
            <Switch checked={preferences.ligatures} onChange={(value) => update('ligatures', value)} label="Ligaduras" />
          </div>
        </div>
      </section>
    </div>
  );
}
