import { Check } from 'lucide-react';
import type { ITheme } from '@xterm/xterm';
import { contrastRatio, customThemeProblem, MIN_TERMINAL_CONTRAST, resolveTerminalTheme, TERMINAL_THEME_OPTIONS, type TerminalCustomColors, type TerminalThemeId } from '../../lib/terminal-theme';

type Colors = { custom: TerminalCustomColors };

/** Mini terminal ilustrativo (3 linhas) com as cores reais do tema. Nunca executa nada. */
function MiniTerminal({ theme }: { theme: ITheme }) {
  return (
    <span className="fr-mini-term" style={{ background: theme.background, color: theme.foreground }} aria-hidden>
      <span><b style={{ color: theme.green }}>~/app</b> $ git status</span>
      <span style={{ color: theme.brightBlack }}>On branch main</span>
      <span><b style={{ color: theme.blue }}>✓</b> clean<i style={{ background: theme.cursor }} /></span>
    </span>
  );
}

/** Galeria em grade dos temas do terminal. A paleta real de cada tema aparece no cartão; "Personalizado" abre os campos de cor. */
export function TerminalThemeGallery({ theme, custom, onTheme, onCustom }: { theme: TerminalThemeId; custom: TerminalCustomColors; onTheme: (id: TerminalThemeId) => void; onCustom: (value: TerminalCustomColors) => void }) {
  const problem = theme === 'custom' ? customThemeProblem(custom) : null;
  const setColor = (key: keyof TerminalCustomColors, value: string) => onCustom({ ...custom, [key]: value });
  return (
    <div className="fr-stack-col">
      <div className="fr-gallery fr-gallery--terminal" role="radiogroup" aria-label="Tema do terminal">
        {TERMINAL_THEME_OPTIONS.map(({ id, label }) => (
          <button key={id} type="button" role="radio" aria-checked={theme === id} aria-label={`Tema do terminal ${label}`} className="fr-gallery-card" onClick={() => onTheme(id)}>
            <MiniTerminal theme={resolveTerminalTheme({ theme: id, custom })} />
            <span className="fr-gallery-meta"><strong>{label}</strong></span>
            <span className="fr-gallery-check" aria-hidden><Check size={12} /></span>
          </button>
        ))}
      </div>
      {theme === 'custom' && (
        <div className="fr-colors" aria-label="Cores do tema personalizado">
          {([['background', 'Fundo'], ['foreground', 'Texto'], ['cursor', 'Cursor'], ['selection', 'Seleção']] as const).map(([key, label]) => (
            <label key={key} className="fr-color">
              <span>{label}</span>
              <span className="fr-color-input">
                <input type="color" aria-label={`${label} (seletor)`} value={/^#[0-9a-f]{6}$/i.test(custom[key]) ? custom[key] : '#000000'} onChange={(event) => setColor(key, event.target.value)} />
                <input aria-label={label} value={custom[key]} onChange={(event) => setColor(key, event.target.value)} spellCheck={false} />
              </span>
            </label>
          ))}
        </div>
      )}
      {problem
        ? <p role="alert" className="fr-error">{problem} O terminal usa o tema preto até a correção.</p>
        : <small className="fr-muted">Contraste mínimo entre texto e fundo: {MIN_TERMINAL_CONTRAST}:1{theme === 'custom' ? ` (atual ${contrastRatio(custom.foreground, custom.background)?.toFixed(1) ?? '—'}:1)` : ''}. O tema não altera o editor nem o Canvas.</small>}
    </div>
  );
}

/** Prévia maior, com fonte, tamanho, altura de linha e cursor das preferências. Texto fixo: nenhum comando é executado. */
export function TerminalPreview({ theme, custom, fontFamily, fontSize, lineHeight, blink }: Colors & { theme: TerminalThemeId; fontFamily: string; fontSize: number; lineHeight: number; blink: boolean }) {
  const resolved = resolveTerminalTheme({ theme, custom });
  const ratio = contrastRatio(resolved.foreground ?? '#fff', resolved.background ?? '#000');
  return (
    <div
      className="fr-term-preview"
      role="img"
      aria-label={`Prévia do terminal, contraste ${ratio ? ratio.toFixed(1) : 'desconhecido'}:1`}
      style={{ background: resolved.background, color: resolved.foreground, fontFamily: `"${fontFamily}", "Geist Mono", monospace`, fontSize, lineHeight }}
    >
      <div><b style={{ color: resolved.green }}>~/projects/cactos</b> $ git status</div>
      <div>On branch <span style={{ background: resolved.selectionBackground }}>main</span></div>
      <div style={{ color: resolved.brightBlack }}>nothing to commit, working tree clean</div>
      <div><b style={{ color: resolved.green }}>~/projects/cactos</b> $ pnpm dev</div>
      <div><span style={{ color: resolved.green }}>✓</span> Development server ready<i className="fr-caret" data-blink={blink || undefined} style={{ background: resolved.cursor }} /></div>
    </div>
  );
}
