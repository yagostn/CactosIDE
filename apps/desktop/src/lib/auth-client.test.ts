import { describe, expect, it, vi } from 'vitest';
import {
  createDesktopPkce,
  desktopOAuthStateMatches,
  exchangeDesktopOAuthCallback,
  oauthErrorMessage,
  requiresCactosAuth,
} from './auth-client';

describe('política de autenticação Cactos', () => {
  it('sempre exige autenticação em qualquer bundle, mesmo com flag false ou ausente', () => {
    expect(requiresCactosAuth(true, 'false')).toBe(true);
    expect(requiresCactosAuth(true, undefined)).toBe(true);
    expect(requiresCactosAuth(true, 'true')).toBe(true);
  });

  it('permite dispensar login somente no servidor de desenvolvimento sem flag obrigatória', () => {
    expect(requiresCactosAuth(false, 'false')).toBe(false);
    expect(requiresCactosAuth(false, undefined)).toBe(false);
    expect(requiresCactosAuth(false, 'true')).toBe(true);
  });
});

describe('vinculação do callback OAuth desktop', () => {
  it('aceita somente o state emitido na URL de autorização', () => {
    expect(desktopOAuthStateMatches('state-esperado', 'state-esperado')).toBe(true);
    expect(desktopOAuthStateMatches('state-esperado', 'state-forjado')).toBe(false);
    expect(desktopOAuthStateMatches(null, 'state-esperado')).toBe(false);
    expect(desktopOAuthStateMatches('state-esperado', '')).toBe(false);
  });

  it('não troca o código nem conclui sessão se o callback trouxer state divergente', async () => {
    const exchange = vi.fn(async () => 'sessão');
    await expect(
      exchangeDesktopOAuthCallback(
        'state-esperado',
        Promise.resolve({ code: 'codigo-forjado', state: 'state-forjado' }),
        exchange,
      ),
    ).rejects.toThrow('não corresponde à solicitação');
    expect(exchange).not.toHaveBeenCalled();
  });

  it('troca o código somente depois de validar o state recebido', async () => {
    const exchange = vi.fn(async (code: string) => `sessão:${code}`);
    await expect(
      exchangeDesktopOAuthCallback(
        'state-esperado',
        Promise.resolve({ code: 'codigo-valido', state: 'state-esperado' }),
        exchange,
      ),
    ).resolves.toBe('sessão:codigo-valido');
    expect(exchange).toHaveBeenCalledWith('codigo-valido');
  });

  it('cancelamento ou conta existente voltam como mensagem clara em português, sem trocar código', async () => {
    const exchange = vi.fn(async () => 'sessão');
    await expect(
      exchangeDesktopOAuthCallback('s', Promise.resolve({ state: 's', error: 'cancelled' }), exchange),
    ).rejects.toThrow('cancelou o login');
    await expect(
      exchangeDesktopOAuthCallback('s', Promise.resolve({ state: 's', error: 'account_exists' }), exchange),
    ).rejects.toThrow('Já existe uma conta Cactos');
    await expect(
      exchangeDesktopOAuthCallback('s', Promise.resolve({ state: 'outro', error: 'cancelled' }), exchange),
    ).rejects.toThrow('não corresponde à solicitação');
    expect(exchange).not.toHaveBeenCalled();
    expect(oauthErrorMessage('motivo-desconhecido')).toMatch(/Tente novamente/);
  });

  it('gera um par PKCE válido: verificador de 43 caracteres e desafio SHA-256 em base64url', async () => {
    const { verifier, challenge } = await createDesktopPkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    expect(challenge).toBe(btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    expect((await createDesktopPkce()).verifier).not.toBe(verifier);
  });
});
