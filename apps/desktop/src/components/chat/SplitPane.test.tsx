import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SplitPane } from './SplitPane';

vi.mock('../layout/use-agent-menu', () => ({ useAgentMenu: () => ({ agents: [
  { id: 'claude', name: 'Claude Code', availability: 'installed' },
  { id: 'cline', name: 'Cline CLI', availability: 'installed' },
  { id: 'mistral-vibe', name: 'Mistral Vibe', availability: 'installed' },
], defaultAgentId: 'claude' }) }));
vi.mock('../BrowserPane', () => ({ BrowserPane: () => <p>navegador aberto</p> }));
vi.mock('../EditorPane', () => ({ EditorPane: () => null }));
vi.mock('../ChatWorkspace', () => ({ ChatWorkspace: () => null }));
vi.mock('../terminal/TerminalTab', () => ({ TerminalTab: () => null }));

describe('painel dividido', () => {
  it('pergunta o que abrir, abre a escolha e fecha no X', async () => {
    const onClose = vi.fn();
    render(<SplitPane project={null} workspace={null} onClose={onClose} onOpenAgentSettings={() => {}} />);
    expect(screen.getByRole('button', { name: /Novo agente Claude Code/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Terminal' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Navegador' }));
    expect(screen.getByText('navegador aberto')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar painel' }));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('agentes só de Terminal não são oferecidos no seletor de chat nativo', async () => {
    render(<SplitPane project={null} workspace={null} onClose={() => {}} onOpenAgentSettings={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Escolher outro agente' }));
    expect(await screen.findByRole('menuitem', { name: 'Claude Code' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Cline CLI' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Mistral Vibe' })).not.toBeInTheDocument();
  });
});
