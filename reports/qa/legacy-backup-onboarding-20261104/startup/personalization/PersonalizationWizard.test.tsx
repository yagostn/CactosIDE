import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CactosAuthContext } from '../../components/AuthGate';
import { PREFERENCES_STORAGE_KEY } from '../../lib/preferences-storage';
import { STARTUP_STORAGE_KEY, defaultStartupState } from '../startup-state';
import { useStartupStore } from '../startup-store';
import { PersonalizationWizard, applyThemeMode, themeModeOf } from './PersonalizationWizard';

const mocks = vi.hoisted(() => ({ scanEnvironment: vi.fn() }));
vi.mock('../setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../setup-service')>()), ...mocks }));
vi.mock('../../lib/taskhub-client', () => ({
  listTaskHubProviders: vi.fn(async () => [{ provider: 'github', configured: true, label: 'GitHub' }]),
  listTaskHubConnections: vi.fn(async () => []),
  connectTaskHubProvider: vi.fn(), getTaskHubFlow: vi.fn(), cancelTaskHubFlow: vi.fn(), disconnectTaskHubConnection: vi.fn(),
}));
vi.mock('../../lib/installed-fonts', () => ({ detectInstalledMonospace: () => ['Menlo', 'JetBrains Mono'] }));

const prefs = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}');
const startup = () => JSON.parse(localStorage.getItem(STARTUP_STORAGE_KEY) ?? '{}');

describe('PersonalizationWizard', () => {
  beforeEach(() => {
    localStorage.clear();
    useStartupStore.setState({ ...defaultStartupState(), reviewing: false });
    mocks.scanEnvironment.mockResolvedValue({ environmentKey: 'local', os: 'macos', architecture: 'arm64', shell: 'zsh', git: null, gh: null, agents: [] });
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
    const preview = screen.getByRole('group', { name: 'Pré-visualização do editor' });
    expect((preview.querySelector('.cp-body') as HTMLElement).style.fontFamily).toContain('Menlo');
    const kinds = new Set([...preview.querySelectorAll('[data-token]')].map((node) => node.getAttribute('data-token')));
    expect(kinds).toEqual(new Set(['comment', 'string', 'keyword', 'number', 'function', 'plain']));
    fireEvent.click(screen.getByRole('tab', { name: 'Python' }));
    expect(preview.textContent).toContain('def somar_pares');
    fireEvent.click(screen.getByRole('radio', { name: 'Tema de código Dracula' }));
    expect(prefs().editorTheme).toBe('dracula');
    expect(preview).toHaveStyle({ background: '#282a36' });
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
    expect(screen.getByLabelText('Resumo das escolhas')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Entrar no Cactos IDE' }));
    expect(startup().personalization.status).toBe('completed');
  });

  it('os 8 temas aparecem como cartões e escolher um aplica e persiste', () => {
    render(<PersonalizationWizard onDone={vi.fn()} />);
    const cards = screen.getAllByRole('radio', { name: /^Tema / });
    expect(cards).toHaveLength(8);
    fireEvent.click(screen.getByRole('radio', { name: 'Tema Aurora' }));
    expect(prefs()).toMatchObject({ theme: 'Aurora', followSystem: false });
    expect(screen.getByRole('radio', { name: 'Tema Aurora' })).toHaveAttribute('aria-checked', 'true');
  });

  it('não repete GitHub nem agentes: as 5 etapas são Aparência, Editor, Terminal, VS Code e Resumo', async () => {
    const labels = ['Aparência', 'Editor', 'Terminal', 'Importar do VS Code', 'Resumo'];
    for (const [index, title] of labels.entries()) {
      useStartupStore.setState({ personalization: { status: 'pending', step: index, at: null } });
      const view = render(<PersonalizationWizard onDone={vi.fn()} />);
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
      expect(screen.queryByRole('switch')).not.toBeInTheDocument();
      expect(screen.queryByText('Host padrão')).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('resumo mostra as escolhas reais e a intenção do GitHub sem criar conexão', async () => {
    useStartupStore.setState({ personalization: { status: 'pending', step: 4, at: null }, onboarding: { ...defaultStartupState().onboarding, choices: { ...defaultStartupState().onboarding.choices, githubIntent: 'connect' } } });
    mocks.scanEnvironment.mockResolvedValue({ environmentKey: 'local', os: 'macos', architecture: 'arm64', shell: 'zsh', git: null, gh: null, agents: [{ id: 'claude', name: 'Claude Code', path: '/x', version: '1', detected: true, status: 'active', compatibility: 'x' }] });
    render(<PersonalizationWizard onDone={vi.fn()} />);
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByText(/Autorização pendente/)).toBeInTheDocument();
  });

  it('intenção de GitHub guardada no onboarding é retomada após o login (oferece conectar, sem abrir sozinho)', async () => {
    const withIntent = { ...defaultStartupState().onboarding, choices: { ...defaultStartupState().onboarding.choices, githubIntent: 'connect' as const } };
    useStartupStore.setState({ onboarding: withIntent });
    const view = render(<PersonalizationWizard onDone={vi.fn()} />);
    expect(screen.queryByRole('region', { name: 'Conexão do GitHub pendente' })).not.toBeInTheDocument();
    view.unmount();
    render(<CactosAuthContext.Provider value={{ user: { id: 'u' } } as never}><PersonalizationWizard onDone={vi.fn()} /></CactosAuthContext.Provider>);
    expect(screen.getByRole('region', { name: 'Conexão do GitHub pendente' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Conectar GitHub/ })).toBeInTheDocument();
  });
});
