import { describe, expect, it } from 'vitest';
import { TEXT_TONES, THEMES } from '../components/settings/preferences';
import { oklchContrast } from './oklch-contrast';

describe('contraste WCAG AA dos temas (calculado a partir dos tokens reais)', () => {
  it('o conversor reproduz referências conhecidas', () => {
    expect(oklchContrast('oklch(100% 0 0)', 'oklch(0% 0 0)')).toBeCloseTo(21, 0);
    expect(oklchContrast('#fff', '#000000')).toBeCloseTo(21, 0);
    expect(oklchContrast('oklch(50% 0 0)', 'oklch(50% 0 0)')).toBeCloseTo(1, 5);
  });

  it.each(THEMES.map((theme) => theme.name))('%s: texto principal, secundário e discreto ≥ 4,5:1 sobre fundo, sidebar e card', (name) => {
    const theme = THEMES.find((item) => item.name === name)!;
    const light = name === 'Daylight' || name === 'Paper' || name === 'GitHub Light';
    const tones = light ? TEXT_TONES.light : TEXT_TONES.dark;
    const failures: string[] = [];
    for (const [surface, background] of Object.entries({ fundo: theme.background, sidebar: theme.sidebar, card: theme.card })) {
      for (const [role, color] of Object.entries({ principal: theme.foreground, secundário: tones.muted, discreto: tones.faint })) {
        const ratio = oklchContrast(color, background);
        if (ratio === null) failures.push(`${role}/${surface}: valor não reconhecido (${color} | ${background})`);
        else if (ratio < 4.5) failures.push(`${role} sobre ${surface}: ${ratio.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
