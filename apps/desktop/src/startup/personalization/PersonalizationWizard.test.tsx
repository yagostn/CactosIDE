import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFERENCES_STORAGE_KEY } from '../../lib/preferences-storage';
import { STARTUP_STORAGE_KEY, defaultStartupState } from '../startup-state';
import { useStartupStore } from '../startup-store';
import { PersonalizationWizard, applyThemeMode, themeModeOf } from './PersonalizationWizard';

const mocks = vi.hoisted(() => ({ scanEnvironment: vi.fn(), readGitSetup: vi.fn() }));
vi.mock('../setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../setup-service')>()), ...mocks }));
vi.mock('../../lib/installed-fonts', () => ({ detectInstalledMonospace: () => ['Menlo', 'JetBrains Mono'] }));

const prefs = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}');
const startup = () => JSON.parse(localStorage.getItem(STARTUP_STORAGE_KEY) ?? '{}');

describe('PersonalizationWizard', () => {
  beforeEach(() => {
    localStorage.clear();
    useStartupStore.setState({ ...defaultStartupState(), reviewing: false });
    mocks.scanEnvironment.mockResolvedValue({ environmentKey: 'local', os: 'macos', architecture: 'arm64', shell: 'zsh', git: null, gh: null, agents: [] });
    mocks.readGitSetup.mockResolvedValue({ gitInstalled: true, gitVersion: 'git version 2.50', userName: 'QA', userEmail: 'qa@test.invalid', ghInstalled: false, ghAuthenticated: false });
  });

  it('mapeia o modo de tema escuro/claro/sistema para as preferências existentes', () => {
    const calls: Array<[string, unknown]> = [];
    const update = ((key: string, value: unknown) => calls.push([key, value])) as never;
    applyThemeMode('light', update);
    applyThemeMode('system', update);
    expect(calls).toEqual([['followSystem', false], ['theme', 'Daylight'], ['followSystem', true]]);
    expect(themeModeOf({ followSystem: true, theme: 'Obsidian' })).toBe('system');
    expect(themeModeOf({ followSystem: false, theme: 'Paper' })).toBe('light');
  });

  it('salva de forma incremental a cada alteração e retoma no passo em que parou', () => {
    const done = vi.fn();
    const view = render(<PersonalizationWizard onDone={done} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Claro' }));
    expect(prefs()).toMatchObject({ theme: 'Daylight', followSystem: false });
    fireEvent.click(screen.getByRole('radio', { name: 'Confortável' }));
    expect(prefs().density).toBe('comfortable');
    fireEvent.click(screen.getByRole('button', { name: /Próximo/ }));
    expect(startup().personalization.step).toBe(1);
    view.unmount();
    render(<PersonalizationWizard onDone={done} />);
    expect(screen.getByRole('heading', { name: 'Editor' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Etapa 2 de 5' })).toBeInTheDocument();
  });

  it('editor: lista só fontes detectadas, aplica tamanho/tab/wrap e atualiza a prévia', () => {
    useStartupStore.setState({ personalization: { status: 'pending', step: 1, at: null } });
    render(<PersonalizationWizard onDone={vi.fn()} />);
    const font = screen.getByLabelText('Fonte monoespaçada') as HTMLSelectElement;
    expect([...font.options].map((option) => option.value)).toEqual(expect.arrayContaining(['Menlo', 'JetBrains Mono']));
    fireEvent.change(font, { target: { value: 'Menlo' } });
    fireEvent.change(screen.getByLabelText('Tamanho da tabulação'), { target: { value: '4' } });
    fireEvent.click(screen.getByLabelText(/Quebra de linha/));
    expect(prefs()).toMatchObject({ editorFont: 'Menlo', tabSize: 4, wordWrap: false });
    const preview = screen.getByRole('img', { name: 'Pré-visualização do editor' }).querySelector('pre')!;
    expect(preview.style.fontFamily).toContain('Menlo');
  });

  it('terminal: shell indisponível não grava configuração inoperante', () => {
    useStartupStore.setState({ personalization: { status: 'pending', step: 2, at: null } });
    render(<PersonalizationWizard onDone={vi.fn()} />);
    expect(screen.getByText(/Shell padrão:/).textContent).toContain('Indisponível');
    fireEvent.click(screen.getByLabelText('Cursor piscante'));
    expect(prefs().terminalCursorBlink).toBe(false);
    expect(prefs()).not.toHaveProperty('terminalShell');
  });

  it('pular mantém os padrões e conclui o fluxo; concluir marca completed', () => {
    const done = vi.fn();
    const view = render(<PersonalizationWizard onDone={done} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pular por enquanto' }));
    expect(startup().personalization.status).toBe('skipped');
    expect(done).toHaveBeenCalledTimes(1);
    view.unmount();
    useStartupStore.setState({ personalization: { status: 'pending', step: 4, at: null } });
    render(<PersonalizationWizard onDone={done} />);
    expect(screen.getByText(/Agente padrão para Chat e Canvas:/).textContent).toContain('Indisponível');
    fireEvent.click(screen.getByRole('button', { name: /Concluir/ }));
    expect(startup().personalization.status).toBe('completed');
  });

  it('passo Git/GitHub mostra o estado atual sem criar conexão', async () => {
    useStartupStore.setState({ personalization: { status: 'pending', step: 3, at: null } });
    render(<PersonalizationWizard onDone={vi.fn()} />);
    expect(await screen.findByText('QA <qa@test.invalid>')).toBeInTheDocument();
    expect(screen.getByText(/Nenhuma conexão é criada nesta etapa/)).toBeInTheDocument();
  });
});
