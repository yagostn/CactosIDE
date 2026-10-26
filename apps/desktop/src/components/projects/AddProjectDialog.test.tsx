import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { AddProjectDialog } from './AddProjectDialog';

const project: Project = { id: 'p1', name: 'repo', path: '/Users/a/repo', createdAt: '', updatedAt: '' };
const mocks = vi.hoisted(() => ({
  isTauriRuntime: true,
  selectDirectory: vi.fn(),
  addExistingProject: vi.fn(),
  cloneProject: vi.fn(),
  createProject: vi.fn(),
  createRemoteProject: vi.fn(),
  listSshConnections: vi.fn(async () => [{ id: 'ssh-1', name: 'VPS', host: 'h.test', port: 22, username: 'u', identityFile: null, forwardAgent: 0, createdAt: '', updatedAt: '' }]),
}));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), ...mocks }));

async function open(onProjectAdded = vi.fn(), initialMode: 'menu' | 'clone' = 'menu') {
  const onOpenChange = vi.fn();
  render(<AddProjectDialog open onOpenChange={onOpenChange} initialMode={initialMode} onProjectAdded={onProjectAdded} />);
  await act(async () => {
    await Promise.resolve();
  });
  return { onOpenChange, onProjectAdded };
}

describe('AddProjectDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.addExistingProject.mockResolvedValue(project);
    mocks.cloneProject.mockResolvedValue(project);
  });

  it('oferece host, navegar pela pasta e as outras formas de adicionar', async () => {
    await open();
    expect(screen.getByRole('dialog', { name: 'Adicionar um projeto' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Navegar pela pasta/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Clonar de URL/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Criar novo projeto/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /SSH · VPS/ })).toBeInTheDocument();
  });

  it('abre uma pasta local existente pelo diálogo nativo e registra o projeto', async () => {
    mocks.selectDirectory.mockResolvedValue('/Users/a/repo');
    const { onProjectAdded, onOpenChange } = await open();
    fireEvent.click(screen.getByRole('button', { name: /Navegar pela pasta/ }));
    await waitFor(() => expect(onProjectAdded).toHaveBeenCalledWith(project));
    expect(mocks.addExistingProject).toHaveBeenCalledWith('/Users/a/repo', 'repo');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('cancelar a seleção não altera nada', async () => {
    mocks.selectDirectory.mockResolvedValue(null);
    const { onProjectAdded } = await open();
    fireEvent.click(screen.getByRole('button', { name: /Navegar pela pasta/ }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.addExistingProject).not.toHaveBeenCalled();
    expect(onProjectAdded).not.toHaveBeenCalled();
  });

  it('exibe o erro do backend sem fechar o diálogo', async () => {
    mocks.selectDirectory.mockResolvedValue('/sem/permissao');
    mocks.addExistingProject.mockRejectedValue('permissão negada');
    const { onProjectAdded, onOpenChange } = await open();
    fireEvent.click(screen.getByRole('button', { name: /Navegar pela pasta/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('permissão negada');
    expect(onProjectAdded).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('valida a URL antes de clonar e clona no destino escolhido', async () => {
    mocks.selectDirectory.mockResolvedValue('/Users/a/code');
    const { onProjectAdded } = await open(vi.fn(), 'clone');
    fireEvent.change(screen.getByLabelText('URL do repositório'), { target: { value: '--upload-pack=x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clonar projeto' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/URL/);
    expect(mocks.cloneProject).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('URL do repositório'), { target: { value: 'https://github.com/acme/repo.git' } });
    fireEvent.click(screen.getByRole('button', { name: /Procurar/ }));
    await waitFor(() => expect(screen.getByLabelText('Clonar dentro de')).toHaveValue('/Users/a/code'));
    fireEvent.click(screen.getByRole('button', { name: 'Clonar projeto' }));
    await waitFor(() => expect(onProjectAdded).toHaveBeenCalled());
    expect(mocks.cloneProject).toHaveBeenCalledWith('repo', 'https://github.com/acme/repo.git', '/Users/a/code/repo', null);
  });

  it('em host SSH usa caminho remoto absoluto e o backend remoto, sem filesystem local', async () => {
    mocks.createRemoteProject.mockResolvedValue({ ...project, path: 'ssh://ssh-1/srv/app' });
    const { onProjectAdded } = await open();
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'ssh-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Navegar pela pasta/ }));
    expect(mocks.selectDirectory).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Caminho absoluto no host'), { target: { value: 'relativo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir projeto remoto' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('caminho absoluto');
    fireEvent.change(screen.getByLabelText('Caminho absoluto no host'), { target: { value: '/srv/app' } });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir projeto remoto' }));
    await waitFor(() => expect(onProjectAdded).toHaveBeenCalled());
    expect(mocks.createRemoteProject).toHaveBeenCalledWith('app', 'ssh-1', '/srv/app');
  });
});
