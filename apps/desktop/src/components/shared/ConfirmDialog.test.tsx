import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';

describe('ConfirmDialog', () => {
  it('confirma o encerramento com a escolha de não perguntar novamente', () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog open title="Parar este agente?" description="Fechar este terminal vai parar o agente." confirmLabel="Parar Agente" destructive dontAskAgainLabel="Não perguntar novamente para terminais em execução" onConfirm={onConfirm} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Não perguntar novamente para terminais em execução' }));
    fireEvent.click(screen.getByRole('button', { name: 'Parar Agente' }));
    expect(onConfirm).toHaveBeenCalledWith(true);
  });

  it('cancelar não encerra o agente', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ConfirmDialog open title="Parar este agente?" description="Fechar este terminal vai parar o agente." onConfirm={onConfirm} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
