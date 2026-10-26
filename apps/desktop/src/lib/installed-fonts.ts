const CANDIDATES = ['Geist Mono', 'SF Mono', 'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Source Code Pro', 'IBM Plex Mono', 'Menlo', 'Monaco', 'Consolas', 'Courier New'];
const SAMPLE = 'mmmmmmmmmmlliWWW0Oo1Il';

export type MeasureText = (font: string) => number;

function canvasMeasure(): MeasureText | null {
  try {
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return null;
    return (font) => {
      context.font = font;
      return context.measureText(SAMPLE).width;
    };
  } catch {
    return null;
  }
}

/**
 * Fontes monoespaçadas realmente instaladas: uma fonte ausente cai no fallback e produz exatamente a mesma
 * largura da fonte de referência. `measure` é injetável para teste (jsdom não tem canvas).
 */
export function detectInstalledMonospace(measure: MeasureText | null = canvasMeasure(), candidates: readonly string[] = CANDIDATES): string[] {
  if (!measure) return [];
  const baselines = ['monospace', 'serif', 'sans-serif'].map((family) => measure(`72px ${family}`));
  return candidates.filter((name) => ['monospace', 'serif', 'sans-serif'].some((family, index) => measure(`72px "${name}", ${family}`) !== baselines[index]));
}
