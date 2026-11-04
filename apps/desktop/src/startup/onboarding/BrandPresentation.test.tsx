import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BrandPresentation } from './BrandPresentation';

describe('BrandPresentation', () => {
  it('mostra a logo completa, a nova mensagem e só as duas ações', () => {
    const view = render(<BrandPresentation onStart={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Um novo jeito de desenvolver.' })).toBeInTheDocument();
    expect(screen.getByText(/Seu código, seus projetos e seus agentes de IA trabalhando em sintonia\. Tudo em um único ambiente, do planejamento à execução\./)).toBeInTheDocument();
    // Logo completa (símbolo + "Cactos IDE") a partir do arquivo oficial, com nome acessível único.
    expect(screen.getByRole('img', { name: 'Cactos IDE' })).toHaveClass('cx-brand--hero', 'cx-brand--animated');
    expect(view.container.querySelectorAll('img[src="/brand/cactos-wordmark-green.png"]')).toHaveLength(2);
    expect(screen.getAllByRole('button').map((button) => button.textContent?.trim())).toEqual(['Começar', 'Pular apresentação']);
    expect(screen.queryByText('Seu código. Seus agentes. Tudo em sintonia.')).not.toBeInTheDocument();
    for (const label of ['Canvas', 'Terminal', 'Chat', 'Agente']) expect(screen.queryByText(label)).not.toBeInTheDocument();
    expect(view.container.querySelector('.fr-flow, .fr-brand-pillars')).toBeNull();
  });

  it('Começar e Pular chamam ações distintas e o botão principal já nasce com foco (nada espera a animação)', () => {
    const onStart = vi.fn();
    const onSkip = vi.fn();
    render(<BrandPresentation onStart={onStart} onSkip={onSkip} />);
    expect(screen.getByRole('button', { name: /Começar/ })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Pular apresentação' }));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Começar/ }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});
