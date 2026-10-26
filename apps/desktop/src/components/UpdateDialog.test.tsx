import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UpdateDialog } from './UpdateDialog';

const update = {
  configured: true,
  available: true,
  currentVersion: '0.1.0',
  version: '0.2.0',
  channel: 'stable' as const,
  notes: '<b>Notas reais</b>',
};

describe('UpdateDialog', () => {
  it('exibe notas como texto e bloqueia instalação com trabalho ativo', () => {
    const onInstall = vi.fn();
    render(
      <UpdateDialog
        update={update}
        progress={null}
        safety={{
          safe: false,
          runningTerminals: 1,
          runningProcesses: 0,
          runningAgents: 0,
          runningWorkflows: 0,
          activeSshSessions: 1,
          reasons: ['1 terminal(is) com processo ativo'],
        }}
        dirtyFileCount={1}
        error={null}
        onInstall={onInstall}
        onCheckSafety={vi.fn()}
        onLater={vi.fn()}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText('Notas reais')).toBeInTheDocument();
    expect(screen.queryByText('<b>Notas reais</b>')).not.toBeInTheDocument();
    expect(screen.getByText(/Salve e finalize o trabalho/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar agora' }));
    expect(onInstall).not.toHaveBeenCalled();
  });

  it('oferece reinício explícito quando o pacote já está pronto', () => {
    const onInstall = vi.fn();
    render(
      <UpdateDialog
        update={update}
        progress={{ phase: 'ready', downloadedBytes: 10, contentLength: 10 }}
        safety={{
          safe: true,
          runningTerminals: 0,
          runningProcesses: 0,
          runningAgents: 0,
          runningWorkflows: 0,
          activeSshSessions: 0,
          reasons: [],
        }}
        dirtyFileCount={0}
        error={null}
        onInstall={onInstall}
        onCheckSafety={vi.fn()}
        onLater={vi.fn()}
        onRetry={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reiniciar para concluir' }));
    expect(onInstall).toHaveBeenCalledOnce();
  });

  it('mantém o foco dentro do modal, fecha com Escape e restaura o foco ao sair', () => {
    const opener = document.createElement('button');
    opener.textContent = 'Abrir atualizações';
    document.body.append(opener);
    opener.focus();
    const onLater = vi.fn();
    const { unmount } = render(
      <UpdateDialog
        update={update}
        progress={null}
        safety={{
          safe: true,
          runningTerminals: 0,
          runningProcesses: 0,
          runningAgents: 0,
          runningWorkflows: 0,
          activeSshSessions: 0,
          reasons: [],
        }}
        dirtyFileCount={0}
        error={null}
        onInstall={vi.fn()}
        onCheckSafety={vi.fn()}
        onLater={onLater}
        onRetry={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Depois' }));
    opener.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    const buttons = dialog.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
    buttons.item(buttons.length - 1).focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(buttons.item(0));

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onLater).toHaveBeenCalledOnce();
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('não permite fechar o modal por Escape durante a instalação', () => {
    const onLater = vi.fn();
    render(
      <UpdateDialog
        update={update}
        progress={{ phase: 'downloading', downloadedBytes: 1, contentLength: 10 }}
        safety={{
          safe: true,
          runningTerminals: 0,
          runningProcesses: 0,
          runningAgents: 0,
          runningWorkflows: 0,
          activeSshSessions: 0,
          reasons: [],
        }}
        dirtyFileCount={0}
        error={null}
        onInstall={vi.fn()}
        onCheckSafety={vi.fn()}
        onLater={onLater}
        onRetry={vi.fn()}
      />,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onLater).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Depois' })).toBeDisabled();
  });
});
