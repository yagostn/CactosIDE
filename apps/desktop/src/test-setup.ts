import '@testing-library/jest-dom/vitest';

// jsdom não implementa estas APIs usadas pela interface.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
for (const method of ['setPointerCapture', 'releasePointerCapture'] as const) {
  if (!(method in Element.prototype)) Object.defineProperty(Element.prototype, method, { value: () => undefined, configurable: true });
}
if (!('hasPointerCapture' in Element.prototype)) Object.defineProperty(Element.prototype, 'hasPointerCapture', { value: () => false, configurable: true });
if (!('scrollIntoView' in Element.prototype)) Object.defineProperty(Element.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });
