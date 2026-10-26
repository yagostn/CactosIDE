import { describe, expect, it } from 'vitest';
import { bufferToText } from './terminal-output';

const line = (text: string, wrapped = false) => ({ isWrapped: wrapped, translateToString: () => text });

describe('saída do terminal', () => {
  it('junta linhas quebradas, mantém as vazias do meio e descarta as do fim', () => {
    const lines = [line('$ pnpm test'), line('linha muito longa que o terminal '), line('quebrou aqui', true), line(''), line('✓ 12 testes'), line(''), line('')];
    expect(bufferToText(lines.length, (index) => lines[index])).toBe('$ pnpm test\nlinha muito longa que o terminal quebrou aqui\n\n✓ 12 testes');
  });
  it('buffer vazio ou com linhas ausentes devolve texto vazio', () => {
    expect(bufferToText(0, () => undefined)).toBe('');
    expect(bufferToText(3, () => undefined)).toBe('');
  });
});
