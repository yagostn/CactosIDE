import { useMemo } from 'react';
import { usePreferences } from '../../components/settings/preferences';
import { useEnvironment } from '../onboarding/use-environment';
import { Row, Select, Stepper, Toggle } from '../shared/controls';
import { TerminalPreview, TerminalThemeGallery } from '../shared/TerminalThemeGallery';
import { fontOptions } from './PersonalizationWizard';

/** Último segmento do caminho do shell (`/bin/zsh` → `zsh`). */
export const shellName = (shell: string): string => shell.split(/[\\/]/).filter(Boolean).pop() ?? shell;

export function TerminalStep() {
  const { preferences, update } = usePreferences();
  const { state } = useEnvironment();
  const fonts = useMemo(() => fontOptions(), []);
  return (
    <div className="fr-stack-col">
      <section className="fr-surface" aria-label="Tema do terminal">
        <h2 className="fr-h2">Tema</h2>
        <TerminalThemeGallery theme={preferences.terminalTheme} custom={preferences.terminalCustom} onTheme={(id) => update('terminalTheme', id)} onCustom={(value) => update('terminalCustom', value)} />
        <TerminalPreview theme={preferences.terminalTheme} custom={preferences.terminalCustom} fontFamily={preferences.terminalFont} fontSize={preferences.terminalFontSize} lineHeight={preferences.terminalLineHeight} blink={preferences.terminalCursorBlink} />
      </section>
      <section className="fr-surface" aria-label="Tipografia e cursor">
        <h2 className="fr-h2">Fonte e cursor</h2>
        <Row label="Fonte" hint="Aplicada ao terminal integrado"><Select label="Fonte do terminal" value={preferences.terminalFont} options={fonts} onChange={(value) => update('terminalFont', value)} /></Row>
        <Row label="Tamanho"><Stepper label="Tamanho da fonte do terminal" value={preferences.terminalFontSize} min={9} max={24} format={(value) => `${value} px`} onChange={(value) => update('terminalFontSize', value)} /></Row>
        <Row label="Altura da linha"><Stepper label="Altura da linha do terminal" value={preferences.terminalLineHeight} min={1} max={2} step={0.05} format={(value) => value.toFixed(2)} onChange={(value) => update('terminalLineHeight', value)} /></Row>
        <Toggle label="Cursor piscante" checked={preferences.terminalCursorBlink} onChange={(value) => update('terminalCursorBlink', value)} />
        <Row label="Shell">{state.status === 'ready' ? <span className="fr-pill">Shell detectado: {shellName(state.env.shell)}</span> : state.status === 'loading' ? <span className="fr-muted">Detectando…</span> : <span className="fr-muted">Indisponível</span>}</Row>
      </section>
    </div>
  );
}
