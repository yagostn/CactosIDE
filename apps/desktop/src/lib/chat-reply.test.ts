import { describe, expect, it } from 'vitest';
import { formatReply, parseReply, replyPreview } from './chat-reply';

describe('resposta a uma mensagem', () => {
  it('vai e volta, preservando o texto digitado', () => {
    const sent = formatReply({ lineId: 'a', author: 'Claude Code', text: 'linha 1\n\n**linha 2**' }, 'e agora?\n> isto é meu');
    expect(parseReply(sent)).toEqual({ author: 'Claude Code', quote: 'linha 1\n\n**linha 2**', body: 'e agora?\n> isto é meu' });
    expect(replyPreview('**Consumo**\n`agy`')).toBe('Consumo agy');
  });
  it('mensagem comum não é tratada como resposta', () => {
    expect(parseReply('> só uma citação minha')).toBeNull();
  });
});
