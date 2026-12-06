import { Check } from 'lucide-react';
import { EDITOR_THEMES, effectivePalette, type EditorPalette, type EditorThemeChoice } from '../../lib/editor-themes';

type Part = { text: string; kind: 'keyword' | 'function' | 'string' | 'comment' | 'number' | 'plain' };

/** Trecho TypeScript colorido com a paleta REAL do tema registrado (nunca uma imagem estática). */
const SNIPPET: Part[][] = [
  [{ text: '// agentes', kind: 'comment' }],
  [{ text: 'const ', kind: 'keyword' }, { text: 'run', kind: 'function' }, { text: ' = ', kind: 'plain' }, { text: 'async', kind: 'keyword' }, { text: ' () => {', kind: 'plain' }],
  [{ text: '  ', kind: 'plain' }, { text: 'await ', kind: 'keyword' }, { text: 'ask', kind: 'function' }, { text: '(', kind: 'plain' }, { text: '"Claude"', kind: 'string' }, { text: ', ', kind: 'plain' }, { text: '3', kind: 'number' }, { text: ');', kind: 'plain' }],
  [{ text: '};', kind: 'plain' }],
];

function Snippet({ palette }: { palette: EditorPalette }) {
  const color: Record<Part['kind'], string> = { keyword: palette.keyword, function: palette.function, string: palette.string, comment: palette.comment, number: palette.number, plain: palette.foreground };
  return (
    <pre className="fr-snippet" style={{ background: palette.background, color: palette.foreground }} aria-hidden>
      {SNIPPET.map((line, row) => (
        <span key={row} className="fr-snippet-line">
          <i style={{ color: palette.comment }}>{row + 1}</i>
          {line.map((part, index) => <span key={index} style={{ color: color[part.kind] }}>{part.text}</span>)}
          {row === 2 && <b className="fr-snippet-caret" style={{ background: palette.function }} />}
        </span>
      ))}
    </pre>
  );
}

/** Galeria dos temas registrados em `EDITOR_THEMES`. "Automático" segue o claro/escuro da interface. */
export function EditorThemeGallery({ choice, light, ideTheme, onChange }: { choice: EditorThemeChoice; light: boolean; ideTheme?: string; onChange: (choice: EditorThemeChoice) => void }) {
  const options: Array<{ id: EditorThemeChoice; name: string; kind: string; palette: EditorPalette }> = [
    { id: 'auto', name: 'Automático', kind: 'acompanha a IDE', palette: effectivePalette('auto', light, ideTheme).palette },
    ...EDITOR_THEMES.map((theme) => ({ id: theme.id, name: theme.name, kind: theme.kind === 'dark' ? 'escuro' : 'claro', palette: theme.palette })),
  ];
  return (
    <div className="fr-gallery" role="radiogroup" aria-label="Tema do editor">
      {options.map((option) => (
        <button key={option.id} type="button" role="radio" aria-checked={choice === option.id} aria-label={`Tema de código ${option.name}`} className="fr-gallery-card" onClick={() => onChange(option.id)}>
          <Snippet palette={option.palette} />
          <span className="fr-gallery-meta"><strong>{option.name}</strong><small>{option.kind}</small></span>
          <span className="fr-gallery-check" aria-hidden><Check size={12} /></span>
        </button>
      ))}
    </div>
  );
}
