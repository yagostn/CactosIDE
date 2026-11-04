import { describe, expect, it } from 'vitest';
import tauriConfigRaw from '../../src-tauri/tauri.conf.json?raw';

/**
 * Regressão da homologação de renderização (2026-11-04): ao embutir o frontend o Tauri injeta um nonce no `style-src`,
 * e com nonce o navegador ignora `'unsafe-inline'`, bloqueando `<style>` dinâmico e `style=""` por atributo. O xterm
 * (renderizador DOM) e o Monaco dependem disso: sem a exceção o terminal desenha com a fonte proporcional da página e o
 * editor perde o syntax highlighting, só no app empacotado (o `tauri dev` não modifica a CSP).
 */
describe('CSP de produção do Tauri', () => {
  const config = JSON.parse(tauriConfigRaw) as {
    app: { security: { csp: Record<string, string[]>; dangerousDisableAssetCspModification?: boolean | string[] } };
  };
  const security = config.app.security;

  it('mantém style-src com unsafe-inline sem deixar o Tauri injetar nonce', () => {
    expect(security.csp['style-src']).toContain("'unsafe-inline'");
    const disabled = security.dangerousDisableAssetCspModification;
    expect(disabled === true || (Array.isArray(disabled) && disabled.includes('style-src'))).toBe(true);
  });
});
