import { contrastRatio, customThemeProblem, MIN_TERMINAL_CONTRAST, resolveTerminalTheme, TERMINAL_THEMES, type TerminalThemeId } from '../../lib/terminal-theme';
import { DEFAULTS, type Preferences } from './preferences';

const OPTIONS: Array<{ id: TerminalThemeId; label: string }> = [
  { id: 'black', label: 'Preto' },
  { id: 'gray', label: 'Cinza' },
  { id: 'white', label: 'Branco' },
  { id: 'custom', label: 'Personalizado' },
];

type Props = { preferences: Preferences; update: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void };

function Preview({ background, foreground, cursor, selection }: { background: string; foreground: string; cursor: string; selection: string }) {
  const ratio = contrastRatio(foreground, background);
  return (
    <div className="cx-term-preview" style={{ background, color: foreground }} role="img" aria-label={`Pré-visualização do terminal, contraste ${ratio ? ratio.toFixed(1) : 'indefinido'} para 1`}>
      <div><span style={{ color: cursor }}>➜</span> cactos-ide <span style={{ opacity: 0.7 }}>git:(main)</span> pnpm test</div>
      <div><span style={{ background: selection }}>✓ 52 testes aprovados</span></div>
      <div style={{ opacity: 0.75 }}>Duração 12,0 s</div>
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
      <div role="radiogroup" aria-label="Tema do terminal" className="cx-segmented cx-segmented--wide">
        {OPTIONS.map(({ id, label }) => (
          <button key={id} type="button" role="radio" aria-checked={preferences.terminalTheme === id} data-active={preferences.terminalTheme === id || undefined} onClick={() => update('terminalTheme', id)}>
            {id !== 'custom' && <i className="cx-swatch" style={{ background: TERMINAL_THEMES[id].background }} aria-hidden />}
            {label}
          </button>
        ))}
      </div>
      <Preview background={resolved.background ?? '#000'} foreground={resolved.foreground ?? '#fff'} cursor={resolved.cursor ?? '#fff'} selection={resolved.selectionBackground ?? '#333'} />
      {preferences.terminalTheme === 'custom' && (
        <div className="cx-color-grid">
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
        </div>
      )}
      {problem ? (
        <p role="alert" className="cx-form-error">{problem} O terminal usa o tema preto até a correção.</p>
      ) : (
        <p className="cx-hint">Contraste mínimo exigido entre texto e fundo: {MIN_TERMINAL_CONTRAST}:1. A paleta ANSI acompanha o fundo claro ou escuro. O tema não altera o editor nem o Canvas.</p>
      )}
    </div>
  );
}
