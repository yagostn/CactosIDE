import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRAND_LOCKUP, BRAND_WIDTH, BrandLogo } from './BrandLogo';
import { StartupFrame } from './StartupFrame';

describe('BrandLogo', () => {
  it('usa o arquivo oficial da logo completa, com proporção fixa em todas as variantes', () => {
    for (const variant of ['hero', 'md', 'sm'] as const) {
      const { unmount } = render(<BrandLogo variant={variant} />);
      const logo = screen.getByRole('img', { name: 'Cactos IDE' });
      expect(logo).toHaveAttribute('src', BRAND_LOCKUP);
      expect(Number(logo.getAttribute('width'))).toBe(BRAND_WIDTH[variant]);
      expect(Number(logo.getAttribute('height'))).toBe(Math.round((BRAND_WIDTH[variant] * 420) / 1505));
      unmount();
    }
    expect(BRAND_WIDTH.hero).toBeGreaterThan(BRAND_WIDTH.md);
    expect(BRAND_WIDTH.md).toBeGreaterThan(BRAND_WIDTH.sm);
  });

  it('animada: duas camadas decorativas do mesmo arquivo e um único nome acessível', () => {
    const { container } = render(<BrandLogo variant="hero" animated />);
    expect(screen.getAllByRole('img', { name: 'Cactos IDE' })).toHaveLength(1);
    const layers = container.querySelectorAll('img');
    expect([...layers].map((layer) => layer.getAttribute('src'))).toEqual([BRAND_LOCKUP, BRAND_LOCKUP]);
    expect([...layers].every((layer) => layer.getAttribute('aria-hidden') === 'true' && layer.getAttribute('alt') === '')).toBe(true);
  });

  it('a moldura coloca a MESMA logo acima do cartão em todas as telas', () => {
    render(<StartupFrame><section aria-label="cartão">x</section></StartupFrame>);
    const logo = screen.getByRole('img', { name: 'Cactos IDE' });
    const card = screen.getByRole('region', { name: 'cartão' });
    expect(logo).toHaveClass('cx-brand--md');
    expect(logo.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('movimento reduzido desliga a entrada animada e só transform/opacity são animados', () => {
    const css = readFileSync(`${__dirname}/../startup.css`, 'utf8');
    const brand = css.slice(css.indexOf('/* ───────── Marca'));
    expect(brand).toMatch(/prefers-reduced-motion: reduce\) \{[^}]*cx-brand-symbol[^}]*animation: none/);
    for (const [, name, body] of brand.matchAll(/@keyframes (cx-brand-[\w-]+) \{([^]*?\})\s*\}/g)) expect(body, name).not.toMatch(/box-shadow|width|height|top|left|margin|filter/);
  });
});
