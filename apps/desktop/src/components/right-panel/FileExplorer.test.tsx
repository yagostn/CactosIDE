import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { useRepoStatus } from '../../stores/repo-status-store';
import { TooltipProvider } from '../shared/Tooltip';
import { FileExplorer } from './FileExplorer';

const mocks = vi.hoisted(() => ({
  listDirectory: vi.fn(),
  createProjectFile: vi.fn(),
  gitStatus: vi.fn(),
  gitCheckIgnored: vi.fn(),
  deletePath: vi.fn(),
  renamePath: vi.fn(),
  createDirectory: vi.fn(),
  copyPath: vi.fn(),
  revealInFileManager: vi.fn(),
  gitNumstat: vi.fn(),
  searchFileNames: vi.fn(),
  searchContent: vi.fn(),
  cancelSearch: vi.fn(),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../../lib/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/runtime')>()),
  isTauriRuntime: true,
  listDirectory: mocks.listDirectory,
  createProjectFile: mocks.createProjectFile,
  gitStatus: mocks.gitStatus,
}));
vi.mock('../../lib/workspace-tools', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/workspace-tools')>()), ...mocks }));

const project: Project = { id: 'p1', name: 'Projeto', path: '/work/projeto com espaço', createdAt: '', updatedAt: '' };
const entry = (path: string, kind: 'file' | 'directory') => ({ name: path.split('/').pop()!, relativePath: path, kind, size: 1, symlink: false });
const TREE: Record<string, ReturnType<typeof entry>[]> = {
  '': [entry('.github', 'directory'), entry('docs', 'directory'), entry('Meu Arquivo.md', 'file'), entry('node_modules', 'directory')],
  '.github': [entry('.github/workflows', 'directory')],
  '.github/workflows': [entry('.github/workflows/ci.yml', 'file'), entry('.github/workflows/release.yml', 'file')],
  docs: [entry('docs/guia.md', 'file')],
  node_modules: [],
};

async function setup(extra: Partial<React.ComponentProps<typeof FileExplorer>> = {}) {
  const props = { onOpenFile: vi.fn(), onPathChange: vi.fn(), ...extra };
  render(
    <TooltipProvider>
      <FileExplorer project={project} active {...props} />
    </TooltipProvider>,
  );
  await screen.findByRole('treeitem', { name: /Meu Arquivo.md/ });
  return props;
}
const item = (name: string | RegExp) => screen.getByRole('treeitem', { name });

describe('FileExplorer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useRepoStatus.setState({ byProject: {} });
    mocks.listDirectory.mockImplementation(async (_path: string, relative: string) => TREE[relative] ?? []);
    mocks.gitCheckIgnored.mockImplementation(async (_path: string, paths: string[]) => paths.filter((path) => path === 'node_modules'));
    mocks.gitNumstat.mockResolvedValue([]);
    mocks.cancelSearch.mockResolvedValue(undefined);
    mocks.gitStatus.mockResolvedValue({
      branch: 'main', upstream: null, ahead: 0, behind: 0,
      changes: [
        { path: '.github/workflows/ci.yml', indexStatus: ' ', worktreeStatus: 'M', conflicted: false },
        { path: 'Meu Arquivo.md', indexStatus: '?', worktreeStatus: '?', conflicted: false },
        { path: 'docs/guia.md', indexStatus: 'U', worktreeStatus: 'U', conflicted: true },
      ],
    });
  });

  it('expande .github > workflows inline, sem substituir a listagem, e mantém vários ramos abertos', async () => {
    await setup();
    fireEvent.click(item(/\.github/));
    fireEvent.click(await screen.findByRole('treeitem', { name: /workflows/ }));
    expect(await screen.findByRole('treeitem', { name: /ci\.yml/ })).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: /release\.yml/ })).toBeInTheDocument();
    // A raiz continua visível e os níveis têm aria-level progressivo.
    expect(item(/docs/)).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: /ci\.yml/ })).toHaveAttribute('aria-level', '3');
    fireEvent.click(item(/docs/));
    expect(await screen.findByRole('treeitem', { name: /guia\.md/ })).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: /ci\.yml/ })).toBeInTheDocument();
    fireEvent.click(item(/workflows/));
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: /ci\.yml/ })).not.toBeInTheDocument());
    expect(screen.getByRole('treeitem', { name: /guia\.md/ })).toBeInTheDocument();
  });

  it('restaura as pastas expandidas após remontar', async () => {
    await setup();
    fireEvent.click(item(/\.github/));
    await screen.findByRole('treeitem', { name: /workflows/ });
    expect(JSON.parse(localStorage.getItem('cactos-ide.tree-expanded.v1:p1')!)).toContain('.github');
    document.body.innerHTML = '';
    await setup();
    expect(await screen.findByRole('treeitem', { name: /workflows/ })).toBeInTheDocument();
  });

  it('abre o arquivo clicado e mostra selos reais do Git (M, U e conflito) sem confundir U com conflito', async () => {
    const props = await setup();
    expect(await screen.findByLabelText('Modificado (não staged)')).toBeInTheDocument();
    fireEvent.click(item(/\.github/));
    await screen.findByRole('treeitem', { name: /workflows/ });
    fireEvent.click(item(/Meu Arquivo/));
    expect(props.onOpenFile).toHaveBeenCalledWith('Meu Arquivo.md');
    expect(within(item(/Meu Arquivo/)).getByLabelText('Não rastreado')).toHaveTextContent('U');
    fireEvent.click(item(/docs/));
    const guia = await screen.findByRole('treeitem', { name: /guia\.md/ });
    expect(within(guia).getByLabelText('Conflito de merge')).toHaveTextContent('!');
    // pasta com alteração dentro herda o selo
    expect(within(item(/\.github/)).getByLabelText(/Modificado/)).toBeInTheDocument();
  });

  it('mostra a contagem de alterações sem a legenda M A D U do Git', async () => {
    await setup();
    expect(screen.getByText('3 alterações')).toBeInTheDocument();
    expect(screen.queryByText(/Adicionado \(staged\)|Modificado|Não rastreado/)).not.toBeInTheDocument();
  });

  it('esmaece itens ignorados e permite ocultá-los', async () => {
    await setup();
    await waitFor(() => expect(item(/node_modules/)).toHaveAttribute('data-ignored', 'true'));
    fireEvent.click(screen.getByRole('button', { name: 'Opções do explorador' }));
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: /Ocultar itens do \.gitignore/ }));
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: /node_modules/ })).not.toBeInTheDocument());
  });

  it('cria arquivo pelo rascunho inline na pasta selecionada, validando nomes duplicados', async () => {
    const props = await setup();
    mocks.createProjectFile.mockResolvedValue(undefined);
    fireEvent.click(item(/docs/));
    await screen.findByRole('treeitem', { name: /guia\.md/ });
    fireEvent.click(screen.getByRole('button', { name: 'Novo arquivo' }));
    const input = await screen.findByLabelText('Nome do novo arquivo');
    fireEvent.change(input, { target: { value: 'guia.md' } });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mocks.createProjectFile).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'novo arquivo.md' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(mocks.createProjectFile).toHaveBeenCalledWith(project.path, 'docs/novo arquivo.md'));
    await waitFor(() => expect(props.onOpenFile).toHaveBeenCalledWith('docs/novo arquivo.md'));
  });

  it('exclui somente após confirmação explícita e avisa o editor', async () => {
    const props = await setup();
    mocks.deletePath.mockResolvedValue(undefined);
    fireEvent.contextMenu(item(/Meu Arquivo/));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Excluir/ }));
    expect(await screen.findByText(/não pode ser desfeita/)).toBeInTheDocument();
    expect(mocks.deletePath).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(mocks.deletePath).toHaveBeenCalledWith(project.path, 'Meu Arquivo.md'));
    expect(props.onPathChange).toHaveBeenCalledWith({ type: 'delete', from: 'Meu Arquivo.md' });
  });

  it('bloqueia renomear caminhos com arquivo aberto e não salvo', async () => {
    await setup({ guardPath: (path) => (path === 'Meu Arquivo.md' ? 'Salve ou feche “Meu Arquivo.md” antes de alterar este caminho.' : null) });
    fireEvent.contextMenu(item(/Meu Arquivo/));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Renomear/ }));
    const input = await screen.findByLabelText('Novo nome');
    fireEvent.change(input, { target: { value: 'outro.md' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Salve ou feche');
    expect(mocks.renamePath).not.toHaveBeenCalled();
  });

  it('renomeia com F2 e informa a mudança de caminho', async () => {
    const props = await setup();
    mocks.renamePath.mockResolvedValue(undefined);
    const row = item(/Meu Arquivo/);
    fireEvent.click(row);
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'F2' });
    const input = await screen.findByLabelText('Novo nome');
    fireEvent.change(input, { target: { value: 'Renomeado.md' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(mocks.renamePath).toHaveBeenCalledWith(project.path, 'Meu Arquivo.md', 'Renomeado.md'));
    expect(props.onPathChange).toHaveBeenCalledWith({ type: 'rename', from: 'Meu Arquivo.md', to: 'Renomeado.md' });
  });

  it('pesquisa por nome e por conteúdo e abre o resultado na linha', async () => {
    const props = await setup();
    mocks.searchFileNames.mockResolvedValue({ matches: [{ path: '.github/workflows/ci.yml', name: 'ci.yml' }], truncated: false, cancelled: false });
    mocks.searchContent.mockResolvedValue({ matches: [{ path: 'src/app.ts', line: 12, column: 6, length: 6, preview: 'const needle = 1;' }], filesScanned: 3, skippedBinary: 1, skippedLarge: 0, skippedEncoding: 0, truncated: false, cancelled: false, remote: false });
    fireEvent.change(screen.getByLabelText('Encontrar arquivos por nome'), { target: { value: 'ci' } });
    const result = await screen.findByRole('button', { name: /ci\.yml/ }, { timeout: 2000 });
    fireEvent.click(result);
    expect(props.onOpenFile).toHaveBeenCalledWith('.github/workflows/ci.yml', undefined);

    fireEvent.click(screen.getByRole('radio', { name: 'Conteúdo' }));
    fireEvent.change(screen.getByLabelText('Pesquisar texto nos arquivos'), { target: { value: 'needle' } });
    const line = await screen.findByTitle('src/app.ts:12', {}, { timeout: 2000 });
    expect(line).toHaveTextContent('const needle = 1;');
    expect(line.querySelector('mark')).toHaveTextContent('needle');
    fireEvent.click(line);
    expect(props.onOpenFile).toHaveBeenLastCalledWith('src/app.ts', 12);
    expect(screen.getByText(/1 binário/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Pesquisar texto nos arquivos'), { target: { value: '' } });
    });
    expect(mocks.cancelSearch).toHaveBeenCalled();
  });
});
