import { describe, expect, it } from 'vitest';
import { detectInstalledMonospace } from './installed-fonts';

// Simula o navegador: fontes instaladas têm largura própria; as ausentes herdam a largura do fallback.
const installed = new Set(['Menlo', 'JetBrains Mono']);
const widths: Record<string, number> = { monospace: 100, serif: 130, 'sans-serif': 120, Menlo: 101, 'JetBrains Mono': 99 };
const measure = (font: string) => {
  const match = /^72px (?:"([^"]+)", )?(.+)$/.exec(font);
  const name = match?.[1];
  return name && installed.has(name) ? widths[name] : widths[match?.[2] ?? 'monospace'];
};

describe('detectInstalledMonospace', () => {
  it('lista apenas fontes cuja largura difere de todos os fallbacks', () => {
    expect(detectInstalledMonospace(measure, ['Geist Mono', 'Menlo', 'JetBrains Mono', 'Fira Code'])).toEqual(['Menlo', 'JetBrains Mono']);
  });
  it('sem canvas devolve lista vazia em vez de inventar fontes', () => {
    expect(detectInstalledMonospace(null)).toEqual([]);
  });
});
