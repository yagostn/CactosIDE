import { describe, expect, it } from 'vitest';
import { terminalStatusTone } from './terminal-status';

describe('terminalStatusTone', () => {
  it('usa verde somente para uma sessão ativa', () => {
    expect(terminalStatusTone('/bin/zsh', true, false)).toBe('green');
  });

  it('usa âmbar durante inicialização, reconexão e encerramento', () => {
    expect(terminalStatusTone('Iniciando shell…', false, false)).toBe('amber');
    expect(terminalStatusTone('Reconectando…', false, false)).toBe('amber');
    expect(terminalStatusTone('Encerrando…', false, false)).toBe('amber');
  });

  it('não marca como ativa uma sessão encerrada ou sem projeto', () => {
    expect(terminalStatusTone('Encerrado · código 0', false, false)).toBe('');
    expect(terminalStatusTone('Aguardando projeto', false, false)).toBe('');
  });

  it('marca falhas em vermelho mesmo sem mensagem de erro adicional', () => {
    expect(terminalStatusTone('Erro', false, false)).toBe('red');
    expect(terminalStatusTone('Iniciando shell…', false, true)).toBe('red');
  });
});
