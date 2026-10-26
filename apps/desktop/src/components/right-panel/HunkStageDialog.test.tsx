import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { HunkStageDialog } from './HunkStageDialog';
import type { ChangeItem } from './git-model';

const mocks = vi.hoisted(() => ({ gitFileDiff: vi.fn(), gitApplyHunk: vi.fn() }));
vi.mock('../../lib/workspace-tools', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/workspace-tools')>()), gitFileDiff: mocks.gitFileDiff, gitApplyHunk: mocks.gitApplyHunk }));

const project = { id: 'p', name: 'P', path: '/work/p', createdAt: '', updatedAt: '' } as Project;
const DIFF = `diff --git a/a.txt b/a.txt
index 1..2 100644
--- a/a.txt
+++ b/a.txt
@@ -1,2 +1,2 @@
-um
+UM
 dois
@@ -20,2 +20,2 @@
 vinte
-trinta
+TRINTA
`;
const item = (kind: ChangeItem['kind']) => ({ path: 'a.txt', kind, badge: { letter: 'M' }, binary: false }) as unknown as ChangeItem;

describe('HunkStageDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.gitFileDiff.mockResolvedValue(DIFF);
    mocks.gitApplyHunk.mockResolvedValue(undefined);
  });

  it('lista os trechos e adiciona ao stage somente o escolhido', async () => {
    const onChanged = vi.fn();
    render(<HunkStageDialog open project={project} item={item('unstaged')} onClose={vi.fn()} onChanged={onChanged} />);
    expect(await screen.findByRole('region', { name: 'Trecho 2' })).toBeInTheDocument();
    expect(mocks.gitFileDiff).toHaveBeenCalledWith('/work/p', 'a.txt', false);
    fireEvent.click(screen.getAllByRole('button', { name: /Adicionar ao stage/ })[1]);
    await waitFor(() => expect(mocks.gitApplyHunk).toHaveBeenCalledTimes(1));
    const [path, patch, unstage] = mocks.gitApplyHunk.mock.calls[0];
    expect(path).toBe('/work/p');
    expect(unstage).toBe(false);
    expect(patch).toContain('+TRINTA');
    expect(patch).not.toContain('+UM');
    expect(onChanged).toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Trecho 2 adicionado ao stage');
  });

  it('em arquivos staged oferece remover do stage com patch reverso', async () => {
    render(<HunkStageDialog open project={project} item={item('staged')} onClose={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click((await screen.findAllByRole('button', { name: /Remover do stage/ }))[0]);
    await waitFor(() => expect(mocks.gitApplyHunk).toHaveBeenCalled());
    expect(mocks.gitFileDiff).toHaveBeenCalledWith('/work/p', 'a.txt', true);
    expect(mocks.gitApplyHunk.mock.calls[0][2]).toBe(true);
  });

  it('mostra o erro do Git sem fechar o diálogo', async () => {
    mocks.gitApplyHunk.mockRejectedValue(new Error('error: patch failed: a.txt:1'));
    render(<HunkStageDialog open project={project} item={item('unstaged')} onClose={vi.fn()} onChanged={vi.fn()} />);
    fireEvent.click((await screen.findAllByRole('button', { name: /Adicionar ao stage/ }))[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('patch failed');
    expect(screen.getByRole('region', { name: 'Trecho 1' })).toBeInTheDocument();
  });

  it('recusa binários', async () => {
    mocks.gitFileDiff.mockResolvedValue('diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n');
    render(<HunkStageDialog open project={project} item={item('unstaged')} onClose={vi.fn()} onChanged={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('binários');
  });
});
