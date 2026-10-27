import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Change, Checkpoint } from '../../lib/checkpoints';
import { CHECKPOINT_SETTINGS_KEY } from '../../lib/checkpoints';
import { DialogHost } from '../shared/dialogs';
import { TooltipProvider } from '../shared/Tooltip';

const mocks = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), changes: vi.fn(), original: vi.fn(), restore: vi.fn(), del: vi.fn(), prune: vi.fn() }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true }));
vi.mock('../../lib/checkpoints', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/checkpoints')>()),
  checkpointList: mocks.list, checkpointCreate: mocks.create, checkpointChanges: mocks.changes, checkpointOriginal: mocks.original,
  checkpointRestore: mocks.restore, checkpointDelete: mocks.del, checkpointPrune: mocks.prune,
}));

import { CheckpointsPanel } from './CheckpointsPanel';

const cp = (id: string, label: string, extra: Partial<Checkpoint> = {}): Checkpoint => ({ id, label, reason: 'r', createdAt: '2026-10-27T10:00:00Z', agentId: null, taskId: null, commit: 'c', baseCommit: null, excluded: [], auto: false, ...extra });
const A = '20261027T100000-aaaaaa';
const B = '20261027T110000-bbbbbb';
const changes: Change[] = [{ path: 'a.txt', status: 'modified' }, { path: 'novo.txt', status: 'added' }, { path: 'src/lib.rs', status: 'deleted' }];
const setup = (props: Partial<React.ComponentProps<typeof CheckpointsPanel>> = {}) => render(<TooltipProvider><DialogHost /><CheckpointsPanel projectPath="/work/app" {...props} /></TooltipProvider>);

describe('painel de Checkpoints', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.list.mockResolvedValue([cp(B, 'Antes de Claude Code', { auto: true, agentId: 'claude', excluded: ['dump.bin'] }), cp(A, 'Meu ponto')]);
    mocks.changes.mockResolvedValue(changes);
    mocks.original.mockResolvedValue('conteúdo original\n');
    mocks.restore.mockResolvedValue({ preCheckpointId: '20261027T120000-cccccc', restored: 2, removed: 0, keptNew: 1 });
    mocks.create.mockResolvedValue({ checkpoint: cp('x', 'novo'), deduplicated: false });
    mocks.prune.mockResolvedValue(0);
  });

  it('lista os checkpoints com agente, "auto" e aviso de arquivo grande fora do snapshot', async () => {
    setup();
    const list = within(await screen.findByRole('list', { name: 'Checkpoints' }));
    const auto = list.getByText('Antes de Claude Code').closest('li') as HTMLElement;
    expect(within(auto).getByText('auto')).toBeInTheDocument();
    expect(auto.querySelector('.ag-muted')).toHaveTextContent(/·\s*Claude Code/);
    expect(within(auto).getByText(/1 arquivo\(s\) grande\(s\) fora/)).toHaveAttribute('title', 'dump.bin');
    expect(within(list.getByText('Meu ponto').closest('li') as HTMLElement).queryByText('auto')).not.toBeInTheDocument();
  });

  it('criar checkpoint manual usa o nome digitado; "nada mudou" é dito com clareza', async () => {
    setup();
    await screen.findByRole('list', { name: 'Checkpoints' });
    fireEvent.change(screen.getByLabelText('Nome do checkpoint'), { target: { value: 'antes do refactor' } });
    fireEvent.click(screen.getByRole('button', { name: /Criar/ }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith('/work/app', 'antes do refactor', 'criado pelo usuário'));
    expect(await screen.findByText('Checkpoint criado.')).toBeInTheDocument();
    mocks.create.mockResolvedValue({ checkpoint: cp(A, 'Meu ponto'), deduplicated: true });
    fireEvent.click(screen.getByRole('button', { name: /Criar/ }));
    expect(await screen.findByText(/Nada mudou desde o último checkpoint/)).toBeInTheDocument();
  });

  it('comparar lista o que mudou (modificado, criado depois, removido) e abre o diff com o conteúdo do checkpoint', async () => {
    const onOpenDiff = vi.fn();
    setup({ onOpenDiff });
    fireEvent.click(await screen.findByRole('button', { name: 'Comparar Meu ponto' }));
    const changesList = within(await screen.findByRole('list', { name: 'Mudanças desde Meu ponto' }));
    expect(changesList.getByText('Modificado')).toBeInTheDocument();
    expect(changesList.getByText('Criado depois')).toBeInTheDocument();
    expect(changesList.getByText('Removido')).toBeInTheDocument();
    expect(changesList.queryByRole('button', { name: 'Ver diff de novo.txt' })).not.toBeInTheDocument(); // não existia no checkpoint
    fireEvent.click(changesList.getByRole('button', { name: 'Ver diff de a.txt' }));
    await waitFor(() => expect(onOpenDiff).toHaveBeenCalledWith('a.txt', 'conteúdo original\n'));
    expect(mocks.original).toHaveBeenCalledWith('/work/app', A, 'a.txt');
  });

  it('projeto idêntico ao checkpoint avisa e não oferece restaurar', async () => {
    mocks.changes.mockResolvedValue([]);
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Comparar Meu ponto' }));
    expect(await screen.findByText(/idêntico a este checkpoint/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Restaurar \d+ arquivo/ })).not.toBeInTheDocument();
  });

  it('restaurar exige confirmação, explica o checkpoint de desfazer e só restaura a seleção', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Comparar Meu ponto' }));
    await screen.findByRole('list', { name: 'Mudanças desde Meu ponto' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Restaurar src/lib.rs' })); // desmarca um
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar 2 arquivo(s)…' }));
    expect(mocks.restore).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/1 arquivo\(s\) voltam ao estado do checkpoint/);
    expect(dialog).toHaveTextContent(/checkpoint “Antes de restaurar”.*desfazer/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(mocks.restore).toHaveBeenCalledWith('/work/app', A, ['a.txt', 'novo.txt'], false));
    expect(await screen.findByText(/2 arquivo\(s\) restaurado\(s\).*1 novo\(s\) mantido\(s\).*Antes de restaurar/)).toBeInTheDocument();
  });

  it('selecionar tudo restaura sem lista de caminhos; remover os criados depois é opt-in e vira parte do aviso', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Comparar Meu ponto' }));
    await screen.findByRole('list', { name: 'Mudanças desde Meu ponto' });
    expect(screen.getByRole('checkbox', { name: /Remover também os arquivos criados depois/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: /Remover também os arquivos criados depois/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar 3 arquivo(s)…' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/1 arquivo\(s\) criado\(s\) depois serão removidos/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restaurar' }));
    await waitFor(() => expect(mocks.restore).toHaveBeenCalledWith('/work/app', A, null, true));
  });

  it('cancelar a confirmação não restaura nada', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Comparar Meu ponto' }));
    await screen.findByRole('list', { name: 'Mudanças desde Meu ponto' });
    fireEvent.click(screen.getByRole('button', { name: /Restaurar 3 arquivo/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.restore).not.toHaveBeenCalled();
  });

  it('excluir pede confirmação e explica que arquivos e Git não são tocados', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Excluir Meu ponto' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/seus arquivos e o histórico do Git não são tocados/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(mocks.del).toHaveBeenCalledWith('/work/app', A));
  });

  it('configurações: automático liga/desliga e "manter N" poda o excedente', async () => {
    setup();
    await screen.findByRole('list', { name: 'Checkpoints' });
    const toggle = screen.getByRole('switch', { name: 'Checkpoint automático antes de sessões de agente' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    expect(JSON.parse(localStorage.getItem(CHECKPOINT_SETTINGS_KEY) as string).auto).toBe(false);
    fireEvent.change(screen.getByLabelText('Quantidade a manter'), { target: { value: '1' } });
    mocks.prune.mockResolvedValue(1);
    fireEvent.click(screen.getByRole('button', { name: 'Podar' }));
    await waitFor(() => expect(mocks.prune).toHaveBeenCalledWith('/work/app', 1));
    expect(await screen.findByText('1 checkpoint(s) antigo(s) removido(s).')).toBeInTheDocument();
  });

  it('sem projeto, em SSH ou com erro do backend: explica e não opera', async () => {
    const view = setup({ projectPath: null });
    expect(await screen.findByText(/Abra um projeto para usar checkpoints/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Criar/ })).toBeDisabled();
    view.unmount();
    setup({ unavailableReason: 'Checkpoints ainda não estão disponíveis em projetos SSH.' });
    expect(await screen.findByText(/projetos SSH/)).toBeInTheDocument();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('erro ao listar (ex.: projeto sem Git) mostra o motivo', async () => {
    mocks.list.mockRejectedValue(new Error('erro de Git: checkpoints exigem um repositório Git: rode `git init` neste projeto'));
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent(/rode `git init`/);
  });
});
