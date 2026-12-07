import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRightPanelStore } from '../../stores/right-panel-store';
import { TooltipProvider } from '../shared/Tooltip';
import { RightPanelTabs } from './RightPanelTabs';

describe('RightPanelTabs', () => {
  beforeEach(() => {
    localStorage.clear();
    useRightPanelStore.setState({ activeByWorkspace: {}, fallback: 'files' });
  });

  it('expõe Revisão logo após Arquivos e mantém a aba ativa marcada', () => {
    render(<TooltipProvider><RightPanelTabs active="git" onChange={vi.fn()} /></TooltipProvider>);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual(['Arquivos', 'Revisar alterações dos agentes', 'Git', 'Processos', 'Recursos da máquina', 'Agentes']);
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '-1');
  });

  it('navega por setas circulares e por clique', () => {
    const onChange = vi.fn();
    render(<TooltipProvider><RightPanelTabs active="processes" onChange={onChange} /></TooltipProvider>);
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('resources');
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('git');
    fireEvent.click(screen.getByRole('tab', { name: 'Arquivos' }));
    expect(onChange).toHaveBeenLastCalledWith('files');
    fireEvent.click(screen.getByRole('tab', { name: 'Agentes' }));
    expect(onChange).toHaveBeenLastCalledWith('agents');
  });

  it('persiste a aba ativa por workspace com fallback global', () => {
    const store = useRightPanelStore.getState();
    store.setTab('w1', 'git');
    store.setTab('w2', 'processes');
    expect(useRightPanelStore.getState().tabFor('w1')).toBe('git');
    expect(useRightPanelStore.getState().tabFor('w2')).toBe('processes');
    expect(useRightPanelStore.getState().tabFor('w3')).toBe('processes');
    const saved = JSON.parse(localStorage.getItem('cactos-ide.right-panel.v1')!);
    expect(saved.activeByWorkspace).toEqual({ w1: 'git', w2: 'processes' });
  });
});
