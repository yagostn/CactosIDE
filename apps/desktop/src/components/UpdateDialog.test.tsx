import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateProgress } from '../lib/updater';
import { UpdateDialog } from './UpdateDialog';

const update = {
  configured: true,
  available: true,
  currentVersion: '0.1.0',
  version: '0.2.0',
  channel: 'production' as const,
  notes: '<b>Notas reais</b>',
};

const safe = {
  safe: true,
  runningTerminals: 0,
  runningProcesses: 0,
  runningAgents: 0,
  runningWorkflows: 0,
  activeSshSessions: 0,
  reasons: [],
};
const unsafe = {
  ...safe,
  safe: false,
  runningTerminals: 1,
  activeSshSessions: 1,
  reasons: ['1 terminal(is) com processo ativo'],
};

function setup(props: Partial<React.ComponentProps<typeof UpdateDialog>> = {}) {
  const handlers = {
    onInstall: vi.fn(),
    onCheckSafety: vi.fn(),
    onLater: vi.fn(),
    onRetry: vi.fn(),
  };
  render(
    <UpdateDialog
      update={update}
      progress={null}
      safety={safe}
      dirtyFileCount={0}
      error={null}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

describe('UpdateDialog (pop-up compacto)', () => {
  it('é uma notificação não modal: sem overlay, sem dialog modal e sem roubar o foco', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    setup();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('[aria-modal]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(screen.getByRole('region', { name: 'Atualização do Cactos IDE' })).toBeInTheDocument();
    expect(screen.getByText('Atualização disponível')).toBeInTheDocument();
    expect(screen.getByText('Uma nova versão está pronta para instalar.')).toBeInTheDocument();
    expect(screen.getByText('Cactos IDE 0.2.0')).toBeInTheDocument();
    opener.remove();
  });

  it('mostra as notas só depois de "Ver novidades", como texto, com versões reais', () => {
    setup();
    expect(screen.queryByText('Notas reais')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ver novidades' }));
    expect(screen.getByText('Notas reais')).toBeInTheDocument();
    expect(screen.queryByText('<b>Notas reais</b>')).not.toBeInTheDocument();
    expect(screen.getByText('0.1.0')).toBeInTheDocument();
  });

  it('"Depois" fecha sem instalar, após o fade', () => {
    vi.useFakeTimers();
    const { onLater, onInstall } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Depois' }));
    expect(onLater).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(onLater).toHaveBeenCalledOnce();
    expect(onInstall).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('o X também fecha sem instalar', () => {
    vi.useFakeTimers();
    const { onLater, onInstall } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar atualização' }));
    vi.advanceTimersByTime(250);
    expect(onLater).toHaveBeenCalledOnce();
    expect(onInstall).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('"Atualizar agora" inicia a instalação', () => {
    const { onInstall } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar agora' }));
    expect(onInstall).toHaveBeenCalledWith(false);
  });

  it('exige confirmação quando há trabalho em andamento', () => {
    const { onInstall } = setup({ safety: unsafe, dirtyFileCount: 1 });
    expect(screen.getByText(/Há trabalho em andamento/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Atualizar agora' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar agora' }));
    expect(onInstall).toHaveBeenCalledWith(true);
  });

  it('mostra progresso real, com percentual só quando o tamanho é conhecido', () => {
    const view = (progress: UpdateProgress) => (
      <UpdateDialog
        update={update}
        progress={progress}
        safety={safe}
        dirtyFileCount={0}
        error={null}
        onInstall={vi.fn()}
        onCheckSafety={vi.fn()}
        onLater={vi.fn()}
        onRetry={vi.fn()}
      />
    );
    const { rerender } = render(
      view({ phase: 'downloading', downloadedBytes: 5, contentLength: 10 }),
    );
    expect(screen.getByText('Baixando atualização…')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
    rerender(view({ phase: 'downloading', downloadedBytes: 2048, contentLength: null }));
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByText('2.0 KB recebidos')).toBeInTheDocument();
    rerender(view({ phase: 'verifying', downloadedBytes: 10, contentLength: 10 }));
    expect(screen.getByText('Verificando e instalando atualização…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Fechar atualização' })).not.toBeInTheDocument();
  });

  it('oferece "Reiniciar agora" quando o pacote já está instalado', () => {
    const { onInstall } = setup({
      progress: { phase: 'ready', downloadedBytes: 10, contentLength: 10 },
    });
    expect(screen.getByText('Atualização pronta para concluir')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reiniciar agora' }));
    expect(onInstall).toHaveBeenCalledOnce();
  });

  it('mantém o aviso em erro, com mensagem curta, detalhes técnicos e nova tentativa', () => {
    const { onRetry } = setup({
      progress: { phase: 'failed', downloadedBytes: 0, contentLength: null },
      error: 'assinatura inválida: xyz',
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível concluir a atualização.');
    expect(screen.getByText('Detalhes técnicos')).toBeInTheDocument();
    expect(screen.getByText('assinatura inválida: xyz')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/ }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
