import { describe, expect, it } from 'vitest';
import { copyName, nextCanvasName, orderCanvases, validateCanvasName } from './canvas-names';

describe('nomes de canvas', () => {
  it('gera o menor número livre e não colide depois de exclusões', () => {
    expect(nextCanvasName([])).toBe('Canvas 1');
    expect(nextCanvasName([{ name: 'Canvas 1' }, { name: 'Canvas 2' }])).toBe('Canvas 3');
    expect(nextCanvasName([{ name: 'Canvas 2' }, { name: 'canvas 3' }])).toBe('Canvas 1');
    expect(nextCanvasName([{ name: 'Planejamento' }])).toBe('Canvas 1');
  });

  it('valida vazio, tamanho, controle e duplicado (ignorando o próprio e a caixa)', () => {
    const siblings = [{ id: 'a', name: 'Plano' }, { id: 'b', name: 'Revisão' }];
    expect(validateCanvasName('  ', siblings, null)).toMatch(/Informe/);
    expect(validateCanvasName('x'.repeat(61), siblings, null)).toMatch(/60/);
    expect(validateCanvasName('a\u0007b', siblings, null)).toMatch(/inválidos/);
    expect(validateCanvasName('plano', siblings, null)).toMatch(/Já existe/);
    expect(validateCanvasName('PLANO', siblings, 'a')).toBeNull();
    expect(validateCanvasName('Novo', siblings, 'a')).toBeNull();
  });

  it('nome de cópia é único', () => {
    expect(copyName('Plano', [{ name: 'Plano' }])).toBe('Plano (cópia)');
    expect(copyName('Plano', [{ name: 'Plano' }, { name: 'Plano (cópia)' }])).toBe('Plano (cópia 2)');
  });
});

describe('ordenar e buscar canvas', () => {
  const list = [
    { name: 'Revisão', createdAt: '2026-01-02', updatedAt: '2026-03-01' },
    { name: 'Canvas 10', createdAt: '2026-01-03', updatedAt: '2026-01-05' },
    { name: 'Canvas 2', createdAt: '2026-01-01', updatedAt: '2026-02-01' },
  ];
  it('ordena por criação, por nome (numérico) e por alteração, sem mutar a lista', () => {
    const copy = [...list];
    expect(orderCanvases(list, 'created').map((item) => item.name)).toEqual(['Canvas 2', 'Revisão', 'Canvas 10']);
    expect(orderCanvases(list, 'name').map((item) => item.name)).toEqual(['Canvas 2', 'Canvas 10', 'Revisão']);
    expect(orderCanvases(list, 'recent').map((item) => item.name)).toEqual(['Revisão', 'Canvas 2', 'Canvas 10']);
    expect(list).toEqual(copy);
  });
  it('busca ignora acento e caixa', () => {
    expect(orderCanvases(list, 'name', 'revisao').map((item) => item.name)).toEqual(['Revisão']);
    expect(orderCanvases(list, 'name', 'CANVAS').length).toBe(2);
    expect(orderCanvases(list, 'name', 'zzz')).toEqual([]);
  });
});
