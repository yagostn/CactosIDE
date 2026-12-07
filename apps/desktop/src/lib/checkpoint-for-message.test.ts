import { describe, expect, it } from 'vitest';
import { checkpointForMessage, type Checkpoint } from './checkpoints';

const point = (id: string, at: number, auto = true) => ({ id, auto, createdAt: new Date(at).toISOString() }) as Checkpoint;

describe('checkpoint de cada mensagem', () => {
  const base = Date.parse('2026-01-01T10:00:00Z');
  it('não pega o checkpoint da mensagem seguinte', () => {
    const list = [point('c1', base - 1000), point('c2', base + 4000)];
    expect(checkpointForMessage(list, base)?.id).toBe('c1');
    expect(checkpointForMessage(list, base + 5000)?.id).toBe('c2');
  });
  it('sem checkpoint próprio (antigo ou manual) não oferece nenhum', () => {
    expect(checkpointForMessage([point('velho', base - 86_400_000), point('manual', base - 1000, false)], base)).toBeNull();
  });
});
