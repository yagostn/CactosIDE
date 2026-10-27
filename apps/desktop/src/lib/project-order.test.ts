import { describe, expect, it } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { applyManualOrder, moveId, nudgeId } from './project-order';

const project = (id: string) => ({ id, name: id }) as Project;

describe('ordem manual de projetos', () => {
  it('aplica a ordem salva e põe projetos novos no fim', () => {
    expect(applyManualOrder([project('a'), project('b'), project('c')], ['c', 'a']).map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(applyManualOrder([project('a'), project('b')], []).map((p) => p.id)).toEqual(['a', 'b']);
    expect(applyManualOrder([project('a')], ['removido', 'a']).map((p) => p.id)).toEqual(['a']);
  });
  it('move antes/depois do alvo', () => {
    expect(moveId(['a', 'b', 'c'], 'a', 'c', 'after')).toEqual(['b', 'c', 'a']);
    expect(moveId(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b']);
    expect(moveId(['a', 'b', 'c'], 'b', 'b', 'after')).toEqual(['a', 'b', 'c']);
    expect(moveId(['a', 'b'], 'x', 'a', 'before')).toEqual(['a', 'b']);
  });
  it('um passo para cima/baixo respeita os limites', () => {
    expect(nudgeId(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(nudgeId(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(nudgeId(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(nudgeId(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
  });
});
