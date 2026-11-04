import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../shared/Tooltip';
import { BrandCluster } from './BrandCluster';

describe('BrandCluster', () => {
  it('não mostra seletor de espaço com a lateral recolhida e mantém o botão de expansão', () => {
    const onToggle = vi.fn();
    render(<TooltipProvider><BrandCluster collapsed onToggle={onToggle} /></TooltipProvider>);
    expect(screen.queryByRole('button', { name: /Pessoal/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expandir sidebar' }));
    expect(onToggle).toHaveBeenCalledOnce();
  });
});
