import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Badge, Button, FormField, Input, PanelHeader, SearchInput, SegmentedControl, Skeleton, Switch, Toast } from './index';

describe('biblioteca ui', () => {
  afterEach(() => vi.useRealTimers());

  it('Button: variantes, loading desabilita e anuncia ocupado', () => {
    const onClick = vi.fn();
    const view = render(<Button variant="primary" size="sm" onClick={onClick}>Salvar</Button>);
    const button = screen.getByRole('button', { name: 'Salvar' });
    expect(button).toHaveClass('cx-button', 'cx-button--primary', 'cx-button--sm');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    view.rerender(<Button loading onClick={onClick}>Salvar</Button>);
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Salvar' })).toHaveAttribute('aria-busy', 'true');
  });

  it('FormField liga rótulo, descrição e erro ao controle por aria', () => {
    render(<FormField label="Nome" description="Mínimo de 3 letras" error="Nome muito curto"><Input /></FormField>);
    const input = screen.getByLabelText('Nome');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const describedBy = input.getAttribute('aria-describedby')!.split(' ');
    expect(describedBy).toHaveLength(2);
    expect(screen.getByRole('alert')).toHaveTextContent('Nome muito curto');
    expect(document.getElementById(describedBy[0])).toHaveTextContent('Mínimo de 3 letras');
  });

  it('SearchInput limpa por botão e por Esc', () => {
    const onChange = vi.fn();
    render(<SearchInput label="Buscar" value="abc" onValueChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }));
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Buscar' }), { key: 'Escape' });
    expect(onChange).toHaveBeenNthCalledWith(1, '');
    expect(onChange).toHaveBeenNthCalledWith(2, '');
  });

  it('Switch e SegmentedControl expõem papéis acessíveis', () => {
    const onSwitch = vi.fn();
    const onSegment = vi.fn();
    render(<><Switch checked={false} onChange={onSwitch} label="Ativar" /><SegmentedControl label="Modo" value="a" onChange={onSegment} options={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} /></>);
    fireEvent.click(screen.getByRole('switch', { name: 'Ativar' }));
    expect(onSwitch).toHaveBeenCalledWith(true);
    expect(screen.getByRole('radio', { name: 'A' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: 'B' }));
    expect(onSegment).toHaveBeenCalledWith('b');
  });

  it('Toast: erro usa role=alert e não some sozinho; informativo some após o prazo', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const view = render(<Toast tone="error" onClose={onClose} durationMs={1000}>Falhou</Toast>);
    expect(screen.getByRole('alert')).toHaveTextContent('Falhou');
    act(() => { vi.advanceTimersByTime(2000); });
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(<Toast tone="info" onClose={onClose} durationMs={1000}>Ok</Toast>);
    act(() => { vi.advanceTimersByTime(1100); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Badge, Skeleton e PanelHeader renderizam com semântica mínima', () => {
    render(<><Badge tone="warning">Atenção</Badge><Skeleton label="Carregando lista" /><PanelHeader title="Git" subtitle="main" actions={<button type="button">Ação</button>} /></>);
    expect(screen.getByText('Atenção')).toHaveAttribute('data-tone', 'warning');
    expect(screen.getByRole('status', { name: 'Carregando lista' })).toBeInTheDocument();
    expect(screen.getByText('Git')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ação' })).toBeInTheDocument();
  });
});
