import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DialogHost, askConfirm, askText } from './dialogs';

describe('diálogos do app (substitutos de confirm/prompt)', () => {
  it('sem host usa os diálogos nativos', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await expect(askConfirm({ title: 'Seguir?' })).resolves.toBe(true);
    confirm.mockRestore();
  });

  it('confirmação resolve true/false e destrutiva usa botão de perigo', async () => {
    render(<DialogHost />);
    const accepted = askConfirm({ title: 'Remover a conexão X?', confirmLabel: 'Remover', destructive: true });
    expect(await screen.findByRole('dialog', { name: 'Remover a conexão X?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remover' })).toHaveClass('cx-button--danger');
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }));
    await expect(accepted).resolves.toBe(true);
    const refused = askConfirm({ title: 'Outra?' });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    await expect(refused).resolves.toBe(false);
  });

  it('prompt devolve o texto, null ao cancelar (Esc) e enfileira pedidos', async () => {
    render(<DialogHost />);
    const first = askText({ title: 'Comentar', label: 'Comentário', defaultValue: 'oi' });
    const second = askText({ title: 'Segundo', label: 'Valor' });
    const input = await screen.findByLabelText('Comentário');
    expect(input).toHaveValue('oi');
    fireEvent.change(input, { target: { value: 'olá' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await expect(first).resolves.toBe('olá');
    expect(await screen.findByRole('dialog', { name: 'Segundo' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await expect(second).resolves.toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
