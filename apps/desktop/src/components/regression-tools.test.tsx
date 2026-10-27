import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { useWorkspaceTabs } from '../stores/workspace-tabs-store';
import { BrowserPane } from './BrowserPane';
import { NotesPane } from './NotesPane';
import { SettingsPage } from './settings/SettingsPage';

const mocks = vi.hoisted(() => ({
  listSharedContext: vi.fn(),
  deleteSharedContext: vi.fn(),
  saveSharedContext: vi.fn(),
  listSshConnections: vi.fn(),
  detectAgents: vi.fn(),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/runtime')>()), ...mocks }));

const project = { id: 'p', name: 'P', path: '/work/p', createdAt: '', updatedAt: '' } as Project;
const ssh = { id: 'ssh-1', name: 'VPS', host: 'h.test', port: 22, username: 'u', identityFile: null, forwardAgent: 0, createdAt: '', updatedAt: '' };

describe('ferramentas que saíram do painel direito continuam acessíveis', () => {
  beforeEach(() => {
    localStorage.clear();
    useWorkspaceTabs.getState().reset();
    mocks.listSharedContext.mockResolvedValue([{ id: 'n1', projectPath: '/work/p', kind: 'decision', title: 'Usar SQLite', content: 'Decisão registrada', createdAt: '2026-10-26T10:00:00Z', updatedAt: '2026-10-26T10:00:00Z' }]);
    mocks.listSshConnections.mockResolvedValue([ssh]);
    mocks.detectAgents.mockResolvedValue([]);
  });

  it('abas de ferramenta (navegador, notas, logs) são singletons por projeto', () => {
    const api = useWorkspaceTabs.getState();
    const base = { kind: 'tool' as const, projectId: 'p', workspaceId: null };
    const a = api.open({ ...base, tool: 'browser', title: 'Navegador' });
    expect(api.open({ ...base, tool: 'browser', title: 'Navegador' })).toBe(a);
    expect(api.open({ ...base, tool: 'notes', title: 'Notas' })).not.toBe(a);
    expect(api.open({ ...base, projectId: 'outro', tool: 'browser', title: 'Navegador' })).not.toBe(a);
    expect(JSON.parse(localStorage.getItem('cactos-ide.tabs.v1')!).tabs.map((tab: { tool: string }) => tab.tool)).toEqual(['browser', 'notes', 'browser']);
  });

  it('NotesPane lista o contexto compartilhado dos agentes e BrowserPane navega para a porta escolhida', async () => {
    render(<NotesPane project={project} />);
    expect(await screen.findByText('Usar SQLite')).toBeInTheDocument();
    expect(mocks.listSharedContext).toHaveBeenCalledWith('/work/p', 'project');
    render(<BrowserPane project={project} />);
    fireEvent.click(await screen.findByRole('button', { name: /3000/ }));
    await waitFor(() => expect(document.querySelector('iframe')?.getAttribute('src')).toBe('http://localhost:3000'));
  });

  it('Configurações → Remote SSH volta a abrir terminal remoto e a registrar projeto remoto (regressão do RightPanel)', async () => {
    const onOpenSshTerminal = vi.fn();
    render(<SettingsPage projectPath="/work/p" dirtyFileCount={0} initialCategory="remote" onBack={vi.fn()} onOpenTaskHub={vi.fn()} onOpenSshTerminal={onOpenSshTerminal} onSshProjectCreated={vi.fn()} />);
    const button = await screen.findByRole('button', { name: 'Abrir terminal de VPS' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onOpenSshTerminal).toHaveBeenCalledWith('ssh-1');
  });

  it('Configurações → Agentes CLI concentra a gestão sem botão para uma sala separada', async () => {
    render(<SettingsPage projectPath="/work/p" dirtyFileCount={0} initialCategory="agents" onBack={vi.fn()} onOpenTaskHub={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Configurações avançadas' })).toBeInTheDocument();
    expect(screen.queryByText('Prioridade do modo automático')).not.toBeInTheDocument();
    expect(screen.queryByText('Sala de agentes')).not.toBeInTheDocument();
  });
});
