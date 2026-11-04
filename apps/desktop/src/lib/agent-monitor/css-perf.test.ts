import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const shell = readFileSync(`${__dirname}/../../styles/shell.css`, 'utf8');

/** Regressão de desempenho (2026-11-04): o pulso animava `box-shadow` e custava ~5% de CPU com o painel aberto. */
describe('animações do painel de Agentes', () => {
  const block = shell.slice(shell.indexOf('/* Painel de Agentes: monitor compacto'));
  it('só anima propriedades de compositor (transform/opacity), nunca box-shadow', () => {
    const keyframes = [...block.matchAll(/@keyframes (cx-ag-[\w-]+)\s*\{([\s\S]*?)\}\s*\}?(?=\n|$)/g)];
    expect(keyframes.length).toBeGreaterThan(0);
    for (const [, name, body] of keyframes) expect(body, name).not.toMatch(/box-shadow|width|height|top|left|margin/);
    const animated = [...block.matchAll(/\.cx-ag[^{]*\{[^}]*animation:\s*([\w-]+)/g)].map((match) => match[1]);
    expect(animated).not.toContain('cx-agent-usage-pulse');
  });
  it('desliga as animações com prefers-reduced-motion', () => {
    expect(block).toMatch(/prefers-reduced-motion: reduce[^}]*cx-ag-chip i\[data-pulse\]::after \{ animation: none/);
  });
});
