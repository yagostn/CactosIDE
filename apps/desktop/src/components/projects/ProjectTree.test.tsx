import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSessionRecord, Project, Workspace } from '@cactos-ide/shared-types';
import { PROJECT_ORDER_KEY } from '../../lib/project-order';
import { DEFAULT_WORKSPACE_OPTIONS } from '../../lib/workspace-options';
import { useWorkspaceTabs } from '../../stores/workspace-tabs-store';
import { TooltipProvider } from '../shared/Tooltip';
import { ProjectTree } from './ProjectTree';

const project = (id: string, name: string): Project => ({ id, name, path: `/work/${name}`, createdAt: '', updatedAt: '' });
const projects = [project('p1', 'Alpha'), project('p2', 'Beta'), project('p3', 'Gama')];
const gitInfo = Object.fromEntries(projects.map((p) => [p.id, { loading: false, error: null, remote: null, worktrees: [{ path: p.path, branch: 'refs/heads/main', bare: false }] }])) as never;
const session = (id: string, status: string, extra: Partial<AgentSessionRecord> = {}): AgentSessionRecord => ({ id, agentId: 'claude', projectPath: '/work/Alpha', cwd: '/work/Alpha', externalSessionId: null, status, sandbox: 'read-only', createdAt: new Date().toISOString(), startedAt: new Date(Date.now() - 5 * 60_000).toISOString(), endedAt: null, preview: `Tarefa ${id}`, ...extra });

function setup(agentSessions: AgentSessionRecord[] = [], workspacesByProject: Record<string, Workspace[]> = {}) {
  return render(
    <TooltipProvider>
      <ProjectTree
        projects={projects}
        activeProject={projects[0]}
        workspacesByProject={workspacesByProject}
        activeWorkspace={null}
        gitInfo={gitInfo}
        agentSessions={agentSessions}
        sshConnections={[]}
        options={{ ...DEFAULT_WORKSPACE_OPTIONS, projectIds: null }}
        onProjectSelect={vi.fn()}
        onWorkspaceSelect={vi.fn()}
        onCreateWorkspace={vi.fn()}
        onCreateWorktree={vi.fn()}
        onOpenWorktreeTerminal={vi.fn()}
        onOpenWorktreeAsProject={vi.fn()}
        onCopyPath={vi.fn()}
      />
    </TooltipProvider>,
  );
}
const names = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '').filter((l) => /^Mover /.test(l)).map((l) => l.replace(/^Mover (\S+).*/, '$1'));

describe('ProjectTree: reordenar, conexão e agentes', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('cactos-ide:sidebar-expanded-projects', JSON.stringify(['p1', 'p2', 'p3']));
    useWorkspaceTabs.getState().reset();
  });

  it('reordena com o teclado (↑/↓ no ícone de arrastar) e lembra a ordem', () => {
    const view = setup();
    expect(names()).toEqual(['Alpha', 'Beta', 'Gama']);
    fireEvent.keyDown(screen.getByRole('button', { name: /^Mover Gama/ }), { key: 'ArrowUp' });
    expect(names()).toEqual(['Alpha', 'Gama', 'Beta']);
    expect(JSON.parse(localStorage.getItem(PROJECT_ORDER_KEY)!)).toEqual(['p1', 'p3', 'p2']);
    view.unmount();
    setup();
    expect(names()).toEqual(['Alpha', 'Gama', 'Beta']);
  });

  it('reordena arrastando com o ponteiro para cima e para baixo', () => {
    setup();
    const rows = Array.from(document.querySelectorAll<HTMLElement>('.cx-project'));
    rows.forEach((row, index) => { row.getBoundingClientRect = () => ({ top: index * 100, height: 100, bottom: index * 100 + 100, left: 0, right: 200, width: 200, x: 0, y: index * 100, toJSON: () => ({}) }); });
    const handle = screen.getByRole('button', { name: /^Mover Alpha/ });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 260, pointerId: 1 });
    expect(rows[2]).toHaveAttribute('data-drop', 'after');
    fireEvent.pointerUp(handle, { clientY: 260, pointerId: 1 });
    expect(names()).toEqual(['Beta', 'Gama', 'Alpha']);
    const up = screen.getByRole('button', { name: /^Mover Alpha/ });
    fireEvent.pointerDown(up, { button: 0, pointerId: 1 });
    fireEvent.pointerMove(up, { clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(up, { clientY: 10, pointerId: 1 });
    expect(names()).toEqual(['Alpha', 'Beta', 'Gama']);
  });

  it('um clique sem arrastar não muda a ordem', () => {
    setup();
    const handle = screen.getByRole('button', { name: /^Mover Beta/ });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(names()).toEqual(['Alpha', 'Beta', 'Gama']);
  });

  const connectedDot = (name: string) => {
    const row = screen.getByTitle(`/work/${name}`).closest('.cx-project') as HTMLElement;
    return Array.from(row.querySelectorAll<HTMLElement>('.cx-status-dot'))[0];
  };

  it.each(['terminal', 'chat', 'canvas'] as const)('abrir %s acende a bolinha verde só do projeto certo (sem precisar de agente)', (kind) => {
    useWorkspaceTabs.getState().open({ kind, projectId: 'p2', workspaceId: null, title: kind });
    setup();
    expect(connectedDot('Beta').className).toContain('is-connected');
    expect(connectedDot('Beta')).toHaveAttribute('aria-label', expect.stringMatching(/Conectado/));
    expect(connectedDot('Alpha').className).not.toContain('is-connected');
    expect(connectedDot('Gama').className).not.toContain('is-connected');
  });

  it('fechar a aba apaga a bolinha e arquivo/ferramenta não contam', () => {
    const id = useWorkspaceTabs.getState().open({ kind: 'terminal', projectId: 'p2', workspaceId: null, title: 'zsh' });
    useWorkspaceTabs.getState().open({ kind: 'file', projectId: 'p3', workspaceId: null, title: 'a.ts', path: 'a.ts' });
    setup();
    expect(connectedDot('Beta').className).toContain('is-connected');
    expect(connectedDot('Gama').className).not.toContain('is-connected');
    act(() => useWorkspaceTabs.getState().close(id));
    expect(connectedDot('Beta').className).not.toContain('is-connected');
  });

  it('mostra os agentes em uso do projeto ativo com título, estado e tempo; vários viram "N agentes" recolhível', () => {
    setup([session('a', 'running'), session('b', 'ended', { endedAt: new Date(Date.now() - 2 * 60_000).toISOString() })]);
    const group = screen.getByRole('group', { name: 'Agentes' });
    const head = within(group).getByRole('button', { name: /2 agentes/ });
    expect(within(group).getByText('Tarefa a')).toBeInTheDocument();
    expect(within(group).getByText('Tarefa b')).toBeInTheDocument();
    expect(within(group).getByRole('img', { name: 'Executando' })).toBeInTheDocument();
    expect(within(group).getByRole('img', { name: 'Concluído' })).toBeInTheDocument();
    fireEvent.click(head);
    expect(within(group).queryByText('Tarefa a')).not.toBeInTheDocument();
  });

  it('um único agente aparece direto, sem cabeçalho; sem agentes não há bloco', () => {
    const view = setup([session('solo', 'running')]);
    expect(screen.getByText('Tarefa solo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /agentes/ })).not.toBeInTheDocument();
    view.unmount();
    setup([]);
    expect(screen.queryByRole('group', { name: 'Agentes' })).not.toBeInTheDocument();
  });

  it('exibe o Canvas dentro do cartão principal do seu projeto', () => {
    const workspace: Workspace = { id: 'c1', projectId: 'p1', name: 'Canvas 1', layout: '{}', createdAt: '', updatedAt: '' };
    setup([], { p1: [workspace] });
    const alpha = screen.getByTitle('/work/Alpha').closest('.cx-project') as HTMLElement;
    const canvas = within(alpha).getByRole('button', { name: 'Abrir Canvas 1' });
    expect(canvas.closest('.cx-card')).toBe(within(alpha).getByTitle('main — /work/Alpha').closest('.cx-card'));
    expect(within(screen.getByTitle('/work/Beta').closest('.cx-project') as HTMLElement).queryByRole('button', { name: 'Abrir Canvas 1' })).not.toBeInTheDocument();
  });
});
