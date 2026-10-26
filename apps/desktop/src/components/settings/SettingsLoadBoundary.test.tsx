import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { lazy, Suspense, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SettingsLoadBoundary } from './SettingsLoadBoundary';

function BrokenLazyContent(): never {
  throw new Error('Falha de carregamento');
}

describe('SettingsLoadBoundary', () => {
  it('mantém uma saída acessível e permite tentar novamente ou voltar ao app', () => {
    const onRetry = vi.fn();
    const onBack = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    render(
      <SettingsLoadBoundary onRetry={onRetry} onBack={onBack}>
        <BrokenLazyContent />
      </SettingsLoadBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Configurações indisponíveis');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao app' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onBack).toHaveBeenCalledOnce();
    consoleError.mockRestore();
  });

  it('recria o componente lazy para que uma falha transitória de importação possa ser repetida', async () => {
    let loads = 0;
    const load = async () => {
      loads += 1;
      if (loads === 1) throw new Error('Servidor de desenvolvimento indisponível');
      return { default: () => <div>Configurações carregadas após retry</div> };
    };
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    function Harness() {
      const [attempt, setAttempt] = useState(0);
      const [Page, setPage] = useState(() => lazy(load));
      const retry = () => {
        setPage(() => lazy(load));
        setAttempt((current) => current + 1);
      };
      return (
        <SettingsLoadBoundary key={attempt} onRetry={retry} onBack={vi.fn()}>
          <Suspense fallback={<div role="status">Carregando…</div>}><Page /></Suspense>
        </SettingsLoadBoundary>
      );
    }

    render(<Harness />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Configurações indisponíveis');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await waitFor(() => expect(screen.getByText('Configurações carregadas após retry')).toBeInTheDocument());
    expect(loads).toBe(2);
    consoleError.mockRestore();
  });
});
