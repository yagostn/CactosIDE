import { describe, expect, it } from 'vitest';
import { applySuggestion, findTrigger } from './composer-suggestions';

describe('atalhos do campo de mensagem', () => {
  it('reconhece "/" só no início e "@" no começo de palavra', () => {
    expect(findTrigger('/rev', 4)).toMatchObject({ kind: '/', query: 'rev' });
    expect(findTrigger('abra /rev', 9)).toBeNull();
    expect(findTrigger('veja @src/li', 12)).toMatchObject({ kind: '@', query: 'src/li', start: 5 });
    expect(findTrigger('a@b.com', 7)).toBeNull();
  });
  it('troca só o trecho do atalho', () => {
    const trigger = findTrigger('veja @sr agora', 8)!;
    expect(applySuggestion('veja @sr agora', trigger, '@src/')).toEqual({ value: 'veja @src/ agora', caret: 10 });
  });
});
