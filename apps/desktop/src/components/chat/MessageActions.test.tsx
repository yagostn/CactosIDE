import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChatThread } from './ChatThread';

describe('ações das mensagens', () => {
  it('copia, responde e restaura a partir da pergunta', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const onReply = vi.fn();
    const onRestore = vi.fn();
    render(<ChatThread lines={[{ id: 'u', role: 'user', text: 'faça isso', at: 1000, checkpointId: 'c1' }, { id: 'a', role: 'agent', text: 'feito', at: 2000 }]} agentId="claude" running={false} onOpenFile={() => {}} onReply={onReply} onRestore={onRestore} />);
    const [copyQuestion, copyAnswer] = screen.getAllByRole('button', { name: 'Copiar mensagem' });
    fireEvent.click(copyAnswer);
    expect(writeText).toHaveBeenCalledWith('feito');
    expect(copyQuestion).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Responder' })[0]);
    expect(onReply).toHaveBeenCalledWith({ lineId: 'u', author: 'você', text: 'faça isso' });
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar arquivos para antes desta mensagem' }));
    expect(onRestore).toHaveBeenCalledWith('c1');
  });
});
