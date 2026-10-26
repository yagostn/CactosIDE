import { describe, expect, it } from 'vitest';
import { MAX_TASK_PROMPT, taskPrompt } from './task-link';

describe('tarefa → agente', () => {
  it('gera uma linha com origem, título, descrição e URL válida', () => {
    expect(taskPrompt({ provider: 'github', externalId: '42', title: 'Corrigir login', description: 'Erro 500\nao entrar', externalUrl: 'https://github.com/x/y/issues/42' })).toBe('Tarefa (github #42): Corrigir login — Erro 500 ao entrar — https://github.com/x/y/issues/42');
  });
  it('remove controles (nada que execute ou envie Enter), ignora URL não http(s) e limita o tamanho', () => {
    const text = taskPrompt({ title: 'a\rb\u001b[31m', description: 'x'.repeat(5000), externalUrl: 'javascript:alert(1)' });
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u001f]/);
    expect(text).not.toContain('javascript');
    expect(text.length).toBeLessThanOrEqual(MAX_TASK_PROMPT);
    expect(taskPrompt({})).toBe('Tarefa: Tarefa');
  });
});
