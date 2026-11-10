/** Conversão OKLCH → sRGB e razão de contraste WCAG, para verificar os temas sem depender do navegador. */
export function parseOklch(value: string): { l: number; c: number; h: number } | null {
  const named = value.trim().toLowerCase();
  if (named === 'white') return { l: 1, c: 0, h: 0 };
  const match = /^oklch\(\s*([\d.]+)%\s+([\d.]+)(?:\s+([\d.]+))?\s*\)$/.exec(named);
  return match ? { l: Number(match[1]) / 100, c: Number(match[2]), h: Number(match[3] ?? 0) } : null;
}

export function oklchLuminance({ l, c, h }: { l: number; c: number; h: number }): number {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ].map((channel) => Math.min(1, Math.max(0, channel)));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function hexLuminance(value: string): number | null {
  const match = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const hex = match[1].length === 3
    ? [...match[1]].map((digit) => `${digit}${digit}`).join('')
    : match[1];
  const channels = [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function colorLuminance(value: string): number | null {
  const parsed = parseOklch(value);
  return parsed ? oklchLuminance(parsed) : hexLuminance(value);
}

export function oklchContrast(foreground: string, background: string): number | null {
  const fg = colorLuminance(foreground);
  const bg = colorLuminance(background);
  if (fg === null || bg === null) return null;
  const [light, dark] = [fg, bg].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
