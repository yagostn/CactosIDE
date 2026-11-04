import { useState } from 'react';
import type { Preferences } from '../../components/settings/preferences';
import { tokenColors, type EditorPalette } from '../../lib/editor-themes';
import { SAMPLES, tokenize, type CodeLanguage, type TokenKind } from './code-tokens';

const PALETTE: Record<'dark' | 'light', Record<TokenKind, string>> = {
  dark: { comment: '#6a9955', string: '#ce9178', keyword: '#569cd6', number: '#b5cea8', function: '#dcdcaa', plain: '#d4d4d4' },
  light: { comment: '#008000', string: '#a31515', keyword: '#0000ff', number: '#098658', function: '#795e26', plain: '#1f1f1f' },
};

/** Prévia com as mesmas preferências do editor real (fonte, tamanho, tabulação, quebra, ligaduras, números de linha). */
export function CodePreview({ preferences, light, themePalette }: { preferences: Pick<Preferences, 'editorFont' | 'editorFontSize' | 'tabSize' | 'wordWrap' | 'ligatures'>; light: boolean; /** Paleta do tema de código escolhido; sem ela usa o VS Code Escuro/Claro. */ themePalette?: EditorPalette }) {
  const [language, setLanguage] = useState<CodeLanguage>('ts');
  const palette = themePalette ? tokenColors(themePalette) : PALETTE[light ? 'light' : 'dark'];
  const code = SAMPLES[language].code;
  const lines = code.split('\n').length;
  return (
    <div className="cp" role="group" aria-label="Pré-visualização do editor" style={{ background: themePalette?.background ?? (light ? '#ffffff' : '#1e1e1e'), ['--cp-cursor' as string]: themePalette?.function ?? (light ? '#1f1f1f' : '#d4d4d4'), ['--cp-selection' as string]: themePalette ? `${themePalette.keyword}55` : (light ? '#add6ff' : '#264f78') }}>
      <div className="cp-tabs" role="tablist" aria-label="Linguagem da prévia">
        {(Object.keys(SAMPLES) as CodeLanguage[]).map((id) => <button key={id} type="button" role="tab" aria-selected={language === id} onClick={() => setLanguage(id)}>{SAMPLES[id].label}</button>)}
      </div>
      <div className="cp-body" style={{ fontFamily: `"${preferences.editorFont}", monospace`, fontSize: preferences.editorFontSize, fontVariantLigatures: preferences.ligatures ? 'normal' : 'none' }}>
        <pre className="cp-gutter" aria-hidden style={{ color: themePalette ? `${themePalette.comment}cc` : light ? '#237893' : '#858585' }}>{Array.from({ length: lines }, (_, index) => index + 1).join('\n')}</pre>
        <pre className="cp-code" style={{ tabSize: preferences.tabSize, whiteSpace: preferences.wordWrap ? 'pre-wrap' : 'pre', color: palette.plain }}>
          {tokenize(code, language).map((token, index) => <span key={index} data-token={token.kind} style={{ color: palette[token.kind] }}>{token.text}</span>)}
          <span className="cp-caret" aria-hidden />
        </pre>
      </div>
    </div>
  );
}
