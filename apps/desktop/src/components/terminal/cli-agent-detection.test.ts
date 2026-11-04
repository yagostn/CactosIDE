import { describe, expect, it } from 'vitest';
import { detectCliAgent, detectCliAttention } from './cli-agent-detection';

describe('detectCliAgent', () => {
  it('reconhece o banner do Claude Code em terminal comum', () => {
    expect(detectCliAgent('Claude Code v2.1.317\nSonnet 5.5')).toBe('claude');
  });

  it('não confunde texto solto com um banner de agente', () => {
    expect(detectCliAgent('Instale Claude Code para continuar')).toBeNull();
    expect(detectCliAgent('Claude Code')).toBeNull();
  });
});

describe('detectCliAttention', () => {
  it('reconhece solicitação atual de permissão', () => {
    expect(detectCliAttention('Claude Code\nDo you want to proceed?\n1. Yes\n2. No')).toBe(true);
    expect(detectCliAttention('O comando precisa de permissão necessária')).toBe(true);
  });
  it('ignora menções antigas e textos comuns', () => {
    expect(detectCliAttention(`Do you want to proceed?\n${Array.from({ length: 9 }, () => 'processando').join('\n')}`)).toBe(false);
    expect(detectCliAttention('Leia o arquivo permissions.md')).toBe(false);
  });
});
