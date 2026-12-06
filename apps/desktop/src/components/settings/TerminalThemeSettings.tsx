import { contrastRatio, customThemeProblem, MIN_TERMINAL_CONTRAST, resolveTerminalTheme, TERMINAL_THEME_OPTIONS } from '../../lib/terminal-theme';
import { DEFAULTS, type Preferences } from './preferences';

type Props = { preferences: Preferences; update: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void };

function Preview({ background, foreground, cursor, selection, green, fontFamily, fontSize, lineHeight }: { background: string; foreground: string; cursor: string; selection: string; green: string; fontFamily: string; fontSize: number; lineHeight: number }) {
  const ratio = contrastRatio(foreground, background);
  return (
    <div className="cx-term-preview" style={{ background, color: foreground, fontFamily, fontSize, lineHeight }} role="img" aria-label={`Pré-visualização do terminal, contraste ${ratio ? ratio.toFixed(1) : 'indefinido'} para 1`}>
      <div><span style={{ color: green }}>~/projects/cactos</span> $ git status</div>
      <div>On branch <span style={{ background: selection }}>main</span></div>
      <div style={{ opacity: 0.8 }}>nothing to commit, working tree clean</div>
      <div><span style={{ color: green }}>~/projects/cactos</span> $ pnpm dev</div>
      <div><span style={{ color: green }}>✓</span> Development server ready<span className="cx-term-caret" style={{ background: cursor }} /></div>
    </div>
  );
}

/** Seleção de tema do terminal (preto/cinza/branco/personalizado) com pré-visualização e validação de contraste. */
export function TerminalThemeSettings({ preferences, update }: Props) {
  const resolved = resolveTerminalTheme({ theme: preferences.terminalTheme, custom: preferences.terminalCustom });
  const problem = preferences.terminalTheme === 'custom' ? customThemeProblem(preferences.terminalCustom) : null;
  const setColor = (key: keyof Preferences['terminalCustom'], value: string) => update('terminalCustom', { ...preferences.terminalCustom, [key]: value });
  return (
    <div className="cx-term-theme">
      <div className="cx-term-choice-area">
        <div className="cx-term-choice-heading"><strong>Paletas disponíveis</strong><span>{TERMINAL_THEME_OPTIONS.length} opções</span></div>
        <div role="radiogroup" aria-label="Tema do terminal" className="cx-term-themes">
          {TERMINAL_THEME_OPTIONS.map(({ id, label }) => {
            const palette = id === 'custom' ? resolved : resolveTerminalTheme({ theme: id, custom: preferences.terminalCustom });
            return (
              <button key={id} type="button" role="radio" aria-label={`Paleta ${label}`} aria-checked={preferences.terminalTheme === id} data-active={preferences.terminalTheme === id || undefined} onClick={() => update('terminalTheme', id)}>
                <span className="cx-term-palette-preview" style={{ background: palette.background ?? '#0a0b0d', color: palette.foreground ?? '#fff' }} aria-hidden>
                  <span>Aa</span><i style={{ background: palette.red ?? '#f2777a' }} /><i style={{ background: palette.green ?? '#7ee2a8' }} /><i style={{ background: palette.blue ?? '#6cb6ff' }} />
                </span>
                <span className="cx-term-palette-label">{label}</span>
                {preferences.terminalTheme === id && <span className="cx-term-palette-check" aria-hidden>✓</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="cx-term-window">
        <div className="cx-term-window-bar"><span><i /><i /><i /></span><strong>Prévia do terminal</strong><span>{preferences.terminalFont} · {preferences.terminalFontSize}px</span></div>
        <Preview background={resolved.background ?? '#000'} foreground={resolved.foreground ?? '#fff'} cursor={resolved.cursor ?? '#fff'} selection={resolved.selectionBackground ?? '#333'} green={resolved.green ?? '#7ee2a8'} fontFamily={preferences.terminalFont} fontSize={preferences.terminalFontSize} lineHeight={preferences.terminalLineHeight} />
      </div>
      {preferences.terminalTheme === 'custom' && (
        <div className="cx-term-custom-panel"><div className="cx-term-custom-heading"><strong>Cores personalizadas</strong><span>Use valores HEX com contraste adequado.</span></div><div className="cx-color-grid">
          {([['background', 'Fundo'], ['foreground', 'Texto'], ['cursor', 'Cursor'], ['selection', 'Seleção']] as const).map(([key, label]) => (
            <label key={key} className="cx-color-field">
              <span className="cx-label">{label}</span>
              <span className="cx-input-group">
                <input type="color" aria-label={`${label} (seletor)`} value={/^#[0-9a-f]{6}$/i.test(preferences.terminalCustom[key]) ? preferences.terminalCustom[key] : '#000000'} onChange={(event) => setColor(key, event.target.value)} />
                <input className="cx-input cx-mono" aria-label={label} value={preferences.terminalCustom[key]} onChange={(event) => setColor(key, event.target.value)} spellCheck={false} />
              </span>
            </label>
          ))}
          <button type="button" className="cx-button cx-button--sm" onClick={() => update('terminalCustom', DEFAULTS.terminalCustom)}>Restaurar cores</button>
        </div></div>
      )}
      {problem ? (
        <p role="alert" className="cx-form-error">{problem} O terminal usa o tema preto até a correção.</p>
      ) : (
        <p className="cx-hint">Contraste mínimo exigido entre texto e fundo: {MIN_TERMINAL_CONTRAST}:1. A paleta ANSI acompanha o fundo claro ou escuro. O tema não altera o editor nem o Canvas.</p>
      )}
    </div>
  );
}
