import { EDITOR_THEMES, effectivePalette, type EditorPalette, type EditorThemeChoice } from '../../lib/editor-themes';

const SNIPPET = [
  { text: 'function ', kind: 'keyword' },
  { text: 'CactosIDE', kind: 'function' },
  { text: '() {\n  ', kind: 'plain' },
  { text: 'const ', kind: 'keyword' },
  { text: 'agents', kind: 'plain' },
  { text: ' = [', kind: 'plain' },
  { text: '"Claude"', kind: 'string' },
  { text: '];\n}', kind: 'plain' },
] as const;

function Snippet({ palette }: { palette: EditorPalette }) {
  const color: Record<(typeof SNIPPET)[number]['kind'], string> = {
    keyword: palette.keyword,
    function: palette.function,
    string: palette.string,
    plain: palette.foreground,
  };
  return (
    <pre style={{ background: palette.background, color: palette.foreground }}>
      {SNIPPET.map((part, index) => <span key={index} style={{ color: color[part.kind] }}>{part.text}</span>)}
    </pre>
  );
}

/** Galeria dos temas registrados em `EDITOR_THEMES`. "Automático" segue o claro/escuro da interface. */
export function EditorThemeGallery({ choice, light, onChange }: { choice: EditorThemeChoice; light: boolean; onChange: (choice: EditorThemeChoice) => void }) {
  const options: Array<{ id: EditorThemeChoice; name: string; palette: EditorPalette }> = [
    { id: 'auto', name: 'Automático', palette: effectivePalette('auto', light).palette },
    ...EDITOR_THEMES.map((theme) => ({ id: theme.id, name: theme.name, palette: theme.palette })),
  ];
  return (
    <div className="fr-theme-gallery" role="radiogroup" aria-label="Tema do editor">
      {options.map((option) => (
        <button key={option.id} type="button" role="radio" aria-checked={choice === option.id} aria-label={`Tema de código ${option.name}`} className="fr-theme-card" onClick={() => onChange(option.id)}>
          <Snippet palette={option.palette} />
          <span>{option.name}</span>
        </button>
      ))}
    </div>
  );
}
