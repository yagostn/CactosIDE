import { describe, expect, it } from 'vitest';
import { validateBrowserUrl } from './browser-url';

describe('validação de URL do navegador', () => {
  it('aceita https, completa o esquema e permite http só em localhost', () => {
    expect(validateBrowserUrl('exemplo.com/a')).toEqual({ ok: true, url: 'https://exemplo.com/a' });
    expect(validateBrowserUrl('https://exemplo.com')).toMatchObject({ ok: true });
    expect(validateBrowserUrl('localhost:3000')).toEqual({ ok: true, url: 'http://localhost:3000/' });
    expect(validateBrowserUrl('http://127.0.0.1:8080/x')).toMatchObject({ ok: true });
  });
  it('bloqueia javascript:, data:, file:, ftp:, http remoto e credenciais', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x', 'file:///etc/passwd', 'ftp://x.com', 'http://exemplo.com', 'https://u:p@x.com', 'vbscript:x', 'blob:https://x.com/1']) {
      expect(validateBrowserUrl(bad), bad).toMatchObject({ ok: false });
    }
  });
  it('recusa vazio, controle e URL gigante', () => {
    expect(validateBrowserUrl('   ')).toMatchObject({ ok: false });
    expect(validateBrowserUrl('https://a.com/\u0007')).toMatchObject({ ok: false });
    expect(validateBrowserUrl(`https://a.com/${'x'.repeat(3000)}`)).toMatchObject({ ok: false });
  });
});
