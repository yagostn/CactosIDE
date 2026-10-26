import { describe, expect, it, vi } from 'vitest';
import {
  desktopOAuthStateMatches,
  exchangeDesktopOAuthCallback,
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
});
