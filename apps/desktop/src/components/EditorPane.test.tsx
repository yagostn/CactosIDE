import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@cactos-ide/shared-types';
import { DialogHost } from './shared/dialogs';
import { TooltipProvider } from './shared/Tooltip';

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), watch: vi.fn(), unwatch: vi.fn(), checkpoint: vi.fn(), listeners: new Map<string, (event: { payload: unknown }) => void>() }));

vi.mock('monaco-editor', () => ({}));
vi.mock('monaco-editor/language/typescript/monaco.contribution.js', () => ({}));
vi.mock('monaco-editor/editor/editor.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/language/json/json.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/language/css/css.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/language/html/html.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/language/typescript/ts.worker?worker', () => ({ default: class {} }));
vi.mock('@monaco-editor/react', () => ({
  default: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => <textarea aria-label="Editor" value={value} onChange={(event) => onChange(event.target.value)} />,
  DiffEditor: ({ original, modified }: { original: string; modified: string }) => <div data-testid="diff"><pre data-testid="diff-original">{original}</pre><pre data-testid="diff-modified">{modified}</pre></div>,
  loader: { config: vi.fn() },
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => { mocks.listeners.set(name, handler); return () => mocks.listeners.delete(name); }) }));
vi.mock('../lib/editor-themes', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/editor-themes')>()), registerEditorThemes: vi.fn() }));
vi.mock('../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/runtime')>()), isTauriRuntime: true, readProjectFile: mocks.read, writeProjectFile: mocks.write, watchProjectFiles: mocks.watch, unwatchProjectFiles: mocks.unwatch, readProjectImage: vi.fn(), startLanguageServer: vi.fn(), stopLanguageServer: vi.fn(), sendLanguageServerMessage: vi.fn() }));
vi.mock('../lib/checkpoints', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/checkpoints')>()), checkpointCreate: mocks.checkpoint }));

import { EditorPane } from './EditorPane';

const project: Project = { id: 'p', name: 'Proj', path: '/work/proj', createdAt: '', updatedAt: '' };
const CONFLICT = new Error('erro de permissão: o arquivo mudou no disco desde que foi aberto: a.txt');
const setup = () => render(<TooltipProvider><DialogHost /><EditorPane project={project} filePath="a.txt" openFiles={['a.txt']} diffOriginal={null} onSelectFile={vi.fn()} onCloseFile={vi.fn()} onDirtyChange={vi.fn()} onExitDiff={vi.fn()} /></TooltipProvider>);
const editAndSave = async (text: string) => {
  fireEvent.change(await screen.findByLabelText('Editor'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar arquivo' }));
};

describe('Editor: proteção contra sobrescrita silenciosa', () => {
  beforeEach(() => {
    mocks.listeners.clear();
    mocks.read.mockReset().mockResolvedValue({ relativePath: 'a.txt', content: 'v1\n' });
    mocks.write.mockReset().mockResolvedValue(undefined);
    mocks.watch.mockReset().mockResolvedValue(undefined);
    mocks.unwatch.mockReset().mockResolvedValue(undefined);
    mocks.checkpoint.mockReset().mockResolvedValue({ checkpoint: {}, deduplicated: false });
  });

  it('salvar envia o conteúdo que o editor viu por último para o backend conferir com o disco', async () => {
    setup();
    await editAndSave('v1 editado\n');
    await waitFor(() => expect(mocks.write).toHaveBeenCalledWith('/work/proj', 'a.txt', 'v1 editado\n', 'v1\n'));
    expect(await screen.findByText('Salvo')).toBeInTheDocument();
    // o próximo salvamento já espera o que acabou de ser gravado
    fireEvent.change(screen.getByLabelText('Editor'), { target: { value: 'v3\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar arquivo' }));
    await waitFor(() => expect(mocks.write).toHaveBeenLastCalledWith('/work/proj', 'a.txt', 'v3\n', 'v1 editado\n'));
  });

  it('arquivo alterado por um agente: a gravação é bloqueada, nada é sobrescrito e aparece o que está no disco', async () => {
    mocks.write.mockRejectedValue(CONFLICT);
    setup();
    mocks.read.mockResolvedValue({ relativePath: 'a.txt', content: 'versão do agente\n' }); // o que o disco tem agora
    await editAndSave('minha edição\n');
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(/gravação foi bloqueada.*mudou no disco.*agente ou outro programa/);
    expect(mocks.write).toHaveBeenCalledTimes(1);
    expect(mocks.checkpoint).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Editor')).toHaveValue('minha edição\n'); // a edição do usuário continua intacta
    expect(screen.getByText('Alterado')).toBeInTheDocument();
  });

  it('Comparar mostra o disco à esquerda e a edição à direita', async () => {
    mocks.write.mockRejectedValue(CONFLICT);
    setup();
    mocks.read.mockResolvedValue({ relativePath: 'a.txt', content: 'versão do agente\n' });
    await editAndSave('minha edição\n');
    fireEvent.click(await screen.findByRole('button', { name: 'Comparar' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('diff-original')).toHaveTextContent('versão do agente');
    expect(within(dialog).getByTestId('diff-modified')).toHaveTextContent('minha edição');
  });

  it('Sobrescrever mesmo assim: pede confirmação destrutiva, cria checkpoint antes e só então grava sem a trava', async () => {
    mocks.write.mockRejectedValueOnce(CONFLICT).mockResolvedValue(undefined);
    setup();
    mocks.read.mockResolvedValue({ relativePath: 'a.txt', content: 'versão do agente\n' });
    await editAndSave('minha edição\n');
    fireEvent.click(await screen.findByRole('button', { name: 'Sobrescrever mesmo assim' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/se o projeto não usa Git a versão atual do disco será perdida/);
    expect(mocks.write).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sobrescrever' }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(2));
    expect(mocks.checkpoint).toHaveBeenCalledWith('/work/proj', 'Antes de sobrescrever a.txt', 'arquivo alterado fora da IDE', { auto: true });
    expect(mocks.checkpoint.mock.invocationCallOrder[0]).toBeLessThan(mocks.write.mock.invocationCallOrder[1]);
    expect(mocks.write).toHaveBeenLastCalledWith('/work/proj', 'a.txt', 'minha edição\n'); // sem 4º argumento: grava de fato
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByText('Salvo')).toBeInTheDocument();
  });

  it('cancelar a confirmação não grava nem cria checkpoint', async () => {
    mocks.write.mockRejectedValue(CONFLICT);
    setup();
    mocks.read.mockResolvedValue({ relativePath: 'a.txt', content: 'versão do agente\n' });
    await editAndSave('minha edição\n');
    fireEvent.click(await screen.findByRole('button', { name: 'Sobrescrever mesmo assim' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.write).toHaveBeenCalledTimes(1);
    expect(mocks.checkpoint).not.toHaveBeenCalled();
  });

  it('Recarregar descarta a edição e adota a versão do disco; depois salvar volta a ser guardado por ela', async () => {
    mocks.write.mockRejectedValueOnce(CONFLICT).mockResolvedValue(undefined);
    setup();
    mocks.read.mockResolvedValue({ relativePath: 'a.txt', content: 'versão do agente\n' });
    await editAndSave('minha edição\n');
    fireEvent.click(await screen.findByRole('button', { name: /Recarregar/ }));
    await waitFor(() => expect(screen.getByLabelText('Editor')).toHaveValue('versão do agente\n'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Editor'), { target: { value: 'depois de recarregar\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar arquivo' }));
    await waitFor(() => expect(mocks.write).toHaveBeenLastCalledWith('/work/proj', 'a.txt', 'depois de recarregar\n', 'versão do agente\n'));
  });

  it('Manter edição só esconde o aviso: o próximo salvar continua protegido', async () => {
    mocks.write.mockRejectedValue(CONFLICT);
    setup();
    mocks.read.mockResolvedValue({ relativePath: 'a.txt', content: 'versão do agente\n' });
    await editAndSave('minha edição\n');
    fireEvent.click(await screen.findByRole('button', { name: 'Manter edição' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar arquivo' }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(2));
    expect(mocks.write).toHaveBeenLastCalledWith('/work/proj', 'a.txt', 'minha edição\n', 'v1\n'); // ainda com a trava
    expect(await screen.findByRole('alert')).toHaveTextContent(/bloqueada/);
  });

  it('outros erros de gravação continuam aparecendo como erro comum (sem o fluxo de conflito)', async () => {
    mocks.write.mockRejectedValue(new Error('erro de sistema de arquivos: permissão negada'));
    setup();
    await editAndSave('x\n');
    expect(await screen.findByText(/permissão negada/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sobrescrever mesmo assim' })).not.toBeInTheDocument();
  });

  it('mudança externa SEM edição local recarrega sozinha; com edição local mostra o aviso (sem bloquear ainda)', async () => {
    setup();
    await screen.findByLabelText('Editor');
    mocks.read.mockResolvedValue({ relativePath: 'a.txt', content: 'agente mexeu\n' });
    await act(async () => { mocks.listeners.get('file-change')?.({ payload: { projectPath: '/work/proj', paths: ['a.txt'] } }); });
    await waitFor(() => expect(screen.getByLabelText('Editor')).toHaveValue('agente mexeu\n'));
    fireEvent.change(screen.getByLabelText('Editor'), { target: { value: 'minha edição\n' } });
    mocks.read.mockResolvedValue({ relativePath: 'a.txt', content: 'agente mexeu de novo\n' });
    await act(async () => { mocks.listeners.get('file-change')?.({ payload: { projectPath: '/work/proj', paths: ['a.txt'] } }); });
    expect(await screen.findByText('O arquivo mudou fora da IDE.')).toBeInTheDocument();
    expect(screen.getByLabelText('Editor')).toHaveValue('minha edição\n');
  });

  it('inicia e encerra o watcher real do projeto enquanto o editor está aberto', async () => {
    const view = setup();
    await waitFor(() => expect(mocks.watch).toHaveBeenCalledWith('/work/proj'));
    view.unmount();
    await waitFor(() => expect(mocks.unwatch).toHaveBeenCalledWith('/work/proj'));
  });
});
