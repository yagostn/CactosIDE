import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { useRepoStatus } from '../../stores/repo-status-store';
import { TooltipProvider } from '../shared/Tooltip';
import { GitPanel } from './GitPanel';

const mocks = vi.hoisted(() => ({
  gitBranches: vi.fn(), gitCheckout: vi.fn(), gitCommit: vi.fn(), gitFetch: vi.fn(), gitHistory: vi.fn(), gitPull: vi.fn(), gitPush: vi.fn(),
  gitRemoteUrl: vi.fn(), gitShowFile: vi.fn(), gitStage: vi.fn(), gitStatus: vi.fn(), gitUnstage: vi.fn(), githubAuthStatus: vi.fn(),
  githubCreatePullRequest: vi.fn(), detectAgents: vi.fn(), startAgentSession: vi.fn(), stopAgentSession: vi.fn(),
  gitNumstat: vi.fn(), gitIdentity: vi.fn(), gitRefs: vi.fn(), gitDiscard: vi.fn(), gitFileDiff: vi.fn(), gitCompare: vi.fn(), gitShowFileAt: vi.fn(), gitCommitWithOptions: vi.fn(),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../../lib/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/runtime')>()),
  isTauriRuntime: true,
  ...Object.fromEntries(['gitBranches', 'gitCheckout', 'gitCommit', 'gitFetch', 'gitHistory', 'gitPull', 'gitPush', 'gitRemoteUrl', 'gitShowFile', 'gitStage', 'gitStatus', 'gitUnstage', 'githubAuthStatus', 'githubCreatePullRequest', 'detectAgents', 'startAgentSession', 'stopAgentSession'].map((key) => [key, (mocks as Record<string, unknown>)[key]])),
}));
vi.mock('../../lib/workspace-tools', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/workspace-tools')>()), ...Object.fromEntries(['gitNumstat', 'gitIdentity', 'gitRefs', 'gitDiscard', 'gitFileDiff', 'gitCompare', 'gitShowFileAt', 'gitCommitWithOptions'].map((key) => [key, (mocks as Record<string, unknown>)[key]])) }));

const project: Project = { id: 'g1', name: 'Repo', path: '/work/repo com espaço', createdAt: '', updatedAt: '' };
const status = (overrides = {}) => ({
  branch: 'feat/x', upstream: 'origin/feat/x', ahead: 0, behind: 0,
  changes: [
    { path: 'src/a b.ts', indexStatus: 'M', worktreeStatus: 'M', conflicted: false },
    { path: 'src/c.ts', indexStatus: ' ', worktreeStatus: 'D', conflicted: false },
    { path: 'novo.md', indexStatus: '?', worktreeStatus: '?', conflicted: false },
    { path: 'src/conflito.ts', indexStatus: 'U', worktreeStatus: 'U', conflicted: true },
  ],
  ...overrides,
});

async function setup(props: Partial<React.ComponentProps<typeof GitPanel>> = {}, waitForList = true) {
  const handlers = { onOpenDiff: vi.fn(), onOpenFile: vi.fn(), ...props };
  render(<TooltipProvider><GitPanel project={project} active {...handlers} /></TooltipProvider>);
  if (waitForList) await screen.findByRole('tree', { name: 'Alterações' });
  else await screen.findByRole('region', { name: 'Controle de versão' });
  return handlers;
}

const openMore = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Mais ações do repositório' }));
  return screen.findByRole('menu', { name: 'Mais ações do repositório' });
};
const pickMore = async (name: RegExp | string) => {
  const menu = await openMore();
  fireEvent.click(within(menu).getByRole('menuitem', { name }));
};

describe('GitPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useRepoStatus.setState({ byProject: {} });
    mocks.gitStatus.mockResolvedValue(status());
    mocks.gitNumstat.mockImplementation(async (_p: string, staged: boolean) => (staged ? [{ path: 'src/a b.ts', additions: 5, deletions: 2, binary: false }] : [{ path: 'src/a b.ts', additions: 1, deletions: 1, binary: false }, { path: 'src/c.ts', additions: 0, deletions: 9, binary: false }]));
    mocks.gitBranches.mockResolvedValue([{ name: 'main', current: false }, { name: 'feat/x', current: true }]);
    mocks.gitHistory.mockResolvedValue([{ hash: 'a'.repeat(40), shortHash: 'aaaaaaa', subject: 'feat: algo', author: 'QA', date: '2026-10-26' }]);
    mocks.gitIdentity.mockResolvedValue({ name: 'QA', email: 'qa@test.invalid' });
    mocks.gitRefs.mockResolvedValue([{ name: 'main', kind: 'branch' }, { name: 'feat/x', kind: 'branch' }, { name: 'origin/main', kind: 'remote' }]);
    mocks.gitRemoteUrl.mockResolvedValue('https://github.com/acme/repo.git');
    mocks.githubAuthStatus.mockResolvedValue({ installed: true, authenticated: true, user: 'qa' });
    mocks.gitShowFile.mockResolvedValue('conteúdo HEAD');
    mocks.gitStage.mockResolvedValue(undefined);
    mocks.gitUnstage.mockResolvedValue(undefined);
    mocks.gitCommit.mockResolvedValue('ok');
    mocks.gitDiscard.mockResolvedValue(undefined);
    mocks.detectAgents.mockResolvedValue([]);
  });

  it('separa conflitos, staged, não staged e não rastreados com contagens +/- reais e selos', async () => {
    await setup();
    for (const title of ['Conflitos', 'Staged', 'Não staged', 'Não rastreados']) expect(screen.getAllByText(title).length).toBeGreaterThan(0);
    expect(screen.getByText('ALTERAÇÕES').nextSibling).toHaveTextContent('4');
    const staged = screen.getAllByTitle(/src\/a b\.ts/)[0].closest('.cx-git-row')!;
    expect(within(staged as HTMLElement).getByText('+5')).toBeInTheDocument();
    expect(within(staged as HTMLElement).getByText('−2')).toBeInTheDocument();
    expect(screen.getByText('origin/feat/x', { exact: false })).toBeInTheDocument();
  });

  it('filtra por seção e por caminho (a busca abre pela lupa, como no Orca)', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar alterações' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Novos/ }));
    expect(screen.queryByText('c.ts')).not.toBeInTheDocument();
    expect(screen.getByText('novo.md')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /^Todos/ }));
    fireEvent.change(screen.getByLabelText('Filtrar alterações por caminho'), { target: { value: 'conflito' } });
    expect(screen.queryByText('novo.md')).not.toBeInTheDocument();
    expect(screen.getByText('conflito.ts')).toBeInTheDocument();
  });

  it('faz stage e unstage de arquivo com espaço no nome', async () => {
    await setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar src/a b.ts ao stage' }));
    await waitFor(() => expect(mocks.gitStage).toHaveBeenCalledWith(project.path, 'src/a b.ts'));
    fireEvent.click(await screen.findByRole('button', { name: 'Remover src/a b.ts do stage' }));
    await waitFor(() => expect(mocks.gitUnstage).toHaveBeenCalledWith(project.path, 'src/a b.ts'));
  });

  it('só descarta após confirmação e avisa que arquivos novos serão apagados', async () => {
    await setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar alterações de novo.md' }));
    expect(await screen.findByText(/serão APAGADOS do disco/)).toBeInTheDocument();
    expect(mocks.gitDiscard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(mocks.gitDiscard).toHaveBeenCalledWith(project.path, 'novo.md', true));
  });

  it('abre o diff real no editor (HEAD como original) e usa texto para arquivos excluídos', async () => {
    const { onOpenDiff } = await setup();
    mocks.gitFileDiff.mockResolvedValue('-removido\n+novo');
    fireEvent.click(screen.getAllByTitle(/src\/a b\.ts — clique/)[0]);
    await waitFor(() => expect(onOpenDiff).toHaveBeenCalledWith('src/a b.ts', 'conteúdo HEAD'));
    fireEvent.click(screen.getByTitle(/src\/c\.ts — clique/));
    expect(await screen.findByLabelText('Diff do arquivo')).toHaveTextContent('+novo');
  });

  it('abre arquivo em conflito no editor normal', async () => {
    const { onOpenFile } = await setup();
    fireEvent.click(screen.getByTitle(/src\/conflito\.ts — clique/));
    expect(onOpenFile).toHaveBeenCalledWith('src/conflito.ts');
    expect(screen.getByText(/Há arquivos em conflito/)).toBeInTheDocument();
  });

  it('commit exige staged, mensagem e identidade; usa o comando real', async () => {
    await setup();
    const commit = screen.getByRole('button', { name: /^Commit(\s|$)/ });
    expect(commit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Mensagem do commit'), { target: { value: 'feat: nova coisa' } });
    await waitFor(() => expect(commit).toBeEnabled());
    fireEvent.click(commit);
    await waitFor(() => expect(mocks.gitCommit).toHaveBeenCalledWith(project.path, 'feat: nova coisa'));
    expect((screen.getByLabelText('Mensagem do commit') as HTMLTextAreaElement).value).toBe('');
  });

  it('identidade ausente bloqueia o commit com instrução e sem alterar a configuração', async () => {
    mocks.gitIdentity.mockResolvedValue({ name: null, email: 'qa@test.invalid' });
    await setup();
    fireEvent.change(screen.getByLabelText('Mensagem do commit'), { target: { value: 'x' } });
    expect(await screen.findByText(/Identidade Git ausente \(user\.name\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Commit(\s|$)/ })).toBeDisabled();
  });

  it('amend só com commit ainda não enviado e confirma antes de reescrever', async () => {
    mocks.gitStatus.mockResolvedValue(status({ ahead: 1 }));
    mocks.gitCommitWithOptions.mockResolvedValue('ok');
    await setup();
    const amend = screen.getByRole('checkbox', { name: 'Amend' });
    await waitFor(() => expect(amend).toBeEnabled());
    fireEvent.click(amend);
    fireEvent.change(screen.getByLabelText('Mensagem do commit'), { target: { value: 'feat: corrigida' } });
    fireEvent.click(screen.getByRole('button', { name: /Alterar commit/ }));
    expect(await screen.findByText(/será reescrito/)).toBeInTheDocument();
    expect(mocks.gitCommitWithOptions).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Alterar commit' }).at(-1)!);
    await waitFor(() => expect(mocks.gitCommitWithOptions).toHaveBeenCalledWith(project.path, 'feat: corrigida', true));
  });

  it('amend fica indisponível quando o último commit já foi enviado', async () => {
    await setup();
    expect(screen.getByRole('checkbox', { name: 'Amend' })).toBeDisabled();
  });

  it('push, pull e fetch pedem confirmação e nunca rodam sozinhos', async () => {
    await setup();
    await pickMore(/Enviar commits/);
    expect(await screen.findByText(/Sem force push/)).toBeInTheDocument();
    expect(mocks.gitPush).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(mocks.gitPush).toHaveBeenCalledWith(project.path));
    await pickMore(/Buscar do remoto/);
    expect(await screen.findByText(/contatar https:\/\/github\.com\/acme\/repo\.git/)).toBeInTheDocument();
    expect(mocks.gitFetch).not.toHaveBeenCalled();
  });

  it('repositório sem commits, HEAD desanexado e sem remote mostram explicações', async () => {
    mocks.gitStatus.mockResolvedValue(status({ branch: 'No commits yet on main', upstream: null, changes: [] }));
    mocks.gitBranches.mockResolvedValue([]);
    mocks.gitHistory.mockResolvedValue([]);
    mocks.gitRemoteUrl.mockResolvedValue(null);
    await setup({}, false);
    expect(await screen.findByText(/Repositório sem commits/)).toBeInTheDocument();
    expect(within(await openMore()).getByRole('menuitem', { name: /Enviar commits/ })).toBeDisabled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /Criar PR/ })).toBeDisabled();
  });

  it('HEAD desanexado alerta o usuário', async () => {
    mocks.gitStatus.mockResolvedValue(status({ branch: 'HEAD', upstream: null }));
    await setup();
    expect(await screen.findByText(/HEAD desanexado: commits feitos aqui/)).toBeInTheDocument();
  });

  it('projeto que não é repositório Git mostra estado de erro explicativo', async () => {
    mocks.gitStatus.mockRejectedValue('fatal: not a git repository');
    render(<TooltipProvider><GitPanel project={project} active onOpenDiff={vi.fn()} onOpenFile={vi.fn()} /></TooltipProvider>);
    expect(await screen.findByText('Git indisponível')).toBeInTheDocument();
    expect(screen.getByText(/not a git repository/)).toBeInTheDocument();
  });

  it('Criar PR lista bloqueios reais e exige confirmação explícita', async () => {
    mocks.gitStatus.mockResolvedValue(status({ ahead: 2 }));
    await setup();
    fireEvent.click(await screen.findByRole('button', { name: /Criar PR/ }));
    expect(await screen.findByText(/2 commit\(s\) ainda não enviados/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Criar pull request' })).toBeDisabled();
    expect(screen.getAllByText('acme/repo').length).toBeGreaterThan(0);
  });

  it('Criar PR sem bloqueios só publica depois de revisar e confirmar', async () => {
    mocks.githubCreatePullRequest.mockResolvedValue({ number: 7, title: 't', state: 'OPEN', url: 'https://x/7', headRefName: 'feat/x', baseRefName: 'main', author: null });
    await setup();
    fireEvent.click(await screen.findByRole('button', { name: /Criar PR/ }));
    const create = await screen.findByRole('button', { name: 'Criar pull request' });
    expect(create).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Revisei os dados/ }));
    expect(create).toBeEnabled();
    fireEvent.click(create);
    await waitFor(() => expect(mocks.githubCreatePullRequest).toHaveBeenCalledWith(project.path, 'feat: algo', '', 'main', 'feat/x'));
  });

  it('compara com uma branch base localmente e abre o diff com o ancestral comum', async () => {
    mocks.gitCompare.mockResolvedValue({ base: 'main', mergeBase: 'b'.repeat(40), files: [{ path: 'src/a b.ts', status: 'M', additions: 3, deletions: 1 }] });
    mocks.gitShowFileAt.mockResolvedValue('versão base');
    const { onOpenDiff } = await setup();
    await pickMore('Comparar com uma branch base');
    fireEvent.change(screen.getByLabelText('Branch base da comparação'), { target: { value: 'main' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comparar' }));
    fireEvent.click(await screen.findByTitle('src/a b.ts'));
    await waitFor(() => expect(onOpenDiff).toHaveBeenCalledWith('src/a b.ts', 'versão base'));
    expect(mocks.gitFetch).not.toHaveBeenCalled();
  });

  describe('botão principal inteligente (como no Orca)', () => {
    const clean = (overrides = {}) => status({ changes: [], ...overrides });
    const primary = () => document.querySelector('.cx-composer-commit') as HTMLButtonElement;

    it('com alterações fora do stage o botão é "Colocar tudo em stage" e faz stage de tudo', async () => {
      mocks.gitStatus.mockResolvedValue(status({ changes: [{ path: 'a.ts', indexStatus: ' ', worktreeStatus: 'M', conflicted: false }, { path: 'b.ts', indexStatus: '?', worktreeStatus: '?', conflicted: false }] }));
      await setup();
      expect(primary()).toHaveTextContent('Colocar tudo em stage');
      fireEvent.click(primary());
      await waitFor(() => expect(mocks.gitStage).toHaveBeenCalledTimes(2));
      expect(mocks.gitStage).toHaveBeenCalledWith(project.path, 'a.ts');
      expect(mocks.gitStage).toHaveBeenCalledWith(project.path, 'b.ts');
    });

    it('limpo e à frente do remoto: "Enviar (N)" com confirmação; atrás: "Atualizar (N)"; divergente: bloqueado; em dia: desabilitado', async () => {
      mocks.gitStatus.mockResolvedValue(clean({ ahead: 2 }));
      await setup(undefined, false);
      await waitFor(() => expect(primary()).toHaveTextContent('Enviar (2)'));
      fireEvent.click(primary());
      expect(await screen.findByText(/Envia a branch/)).toBeInTheDocument();
    });

    it('atrás do remoto oferece atualizar; divergência e "em dia" não oferecem ação', async () => {
      mocks.gitStatus.mockResolvedValue(clean({ behind: 3 }));
      const view = render(<TooltipProvider><GitPanel project={project} active onOpenDiff={vi.fn()} onOpenFile={vi.fn()} /></TooltipProvider>);
      await waitFor(() => expect(primary()).toHaveTextContent('Atualizar (3)'));
      view.unmount();
      useRepoStatus.setState({ byProject: {} });
      mocks.gitStatus.mockResolvedValue(clean({ ahead: 1, behind: 1 }));
      const divergent = render(<TooltipProvider><GitPanel project={project} active onOpenDiff={vi.fn()} onOpenFile={vi.fn()} /></TooltipProvider>);
      await waitFor(() => expect(primary()).toHaveTextContent('Branch divergiu'));
      expect(primary()).toBeDisabled();
      divergent.unmount();
      useRepoStatus.setState({ byProject: {} });
      mocks.gitStatus.mockResolvedValue(clean());
      render(<TooltipProvider><GitPanel project={project} active onOpenDiff={vi.fn()} onOpenFile={vi.fn()} /></TooltipProvider>);
      await waitFor(() => expect(primary()).toHaveTextContent('Tudo em dia'));
      expect(primary()).toBeDisabled();
    });

    it('o menu traz todas as ações e mostra os totais +/− e o link do repositório', async () => {
      await setup();
      fireEvent.click(screen.getByRole('button', { name: 'Mais ações do Git' }));
      const menu = await screen.findByRole('menu', { name: 'Mais ações do Git' });
      for (const name of ['Colocar tudo em stage', 'Remover tudo do stage', 'Commit', 'Commit e enviar (push)…', 'Enviar (push)…', 'Atualizar (pull)…', 'Buscar do remoto (fetch)…']) expect(within(menu).getAllByRole('menuitem').some((item) => item.textContent === name)).toBe(true);
      expect(screen.getByTitle('Linhas adicionadas e removidas nas alterações')).toHaveTextContent(/\+\d+/);
      expect(screen.getByRole('button', { name: 'Abrir o repositório no navegador' })).toBeInTheDocument();
    });
  });
});
