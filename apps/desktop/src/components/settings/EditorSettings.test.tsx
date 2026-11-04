import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFERENCES_STORAGE_KEY } from '../../lib/preferences-storage';
import { SettingsPage } from './SettingsPage';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), listSshConnections: vi.fn(async () => []) }));

const prefs = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}');
const open = () => render(<SettingsPage projectPath="/work/p" dirtyFileCount={0} initialCategory="editor" onBack={vi.fn()} onOpenTaskHub={vi.fn()} />);

describe('Configurações → Editor', () => {
  beforeEach(() => localStorage.clear());

  it('mostra tema do código (automático por padrão), prévia, texto e comportamento', async () => {
    open();
    const themes = await screen.findByRole('radiogroup', { name: 'Tema do código' });
    expect(within(themes).getByRole('radio', { name: /Automático/ })).toHaveAttribute('aria-checked', 'true');
    for (const name of ['Cactos Preto', 'Dracula', 'One Dark', 'GitHub Escuro', 'GitHub Claro', 'Tokyo Night', 'Catppuccin Mocha', 'Nord', 'Monokai', 'Solarized Escuro', 'Solarized Claro', 'VS Code Escuro', 'VS Code Claro']) expect(within(themes).getByRole('radio', { name: new RegExp(name) })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Pré-visualização do editor' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Tamanho da fonte' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Altura da linha' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Quebra de linha' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Ligaduras' })).toBeInTheDocument();
  });

  it('escolher um tema salva a preferência e a prévia passa a usar as cores dele', async () => {
    open();
    const themes = await screen.findByRole('radiogroup', { name: 'Tema do código' });
    fireEvent.click(within(themes).getByRole('radio', { name: /Dracula/ }));
    expect(prefs().editorTheme).toBe('dracula');
    expect(within(themes).getByRole('radio', { name: /Dracula/ })).toHaveAttribute('aria-checked', 'true');
    const preview = screen.getByRole('group', { name: 'Pré-visualização do editor' });
    expect(preview.style.background).toMatch(/rgb\(40, 42, 54\)|#282a36/);
    const keyword = preview.querySelector('[data-token="keyword"]') as HTMLElement;
    expect(keyword.style.color).toMatch(/rgb\(255, 121, 198\)|#ff79c6/);
    fireEvent.click(within(themes).getByRole('radio', { name: /Automático/ }));
    expect(prefs().editorTheme).toBe('auto');
  });

  it('fonte, tamanho, tabulação, quebra de linha e ligaduras continuam salvando', async () => {
    open();
    await screen.findByRole('radiogroup', { name: 'Tema do código' });
    fireEvent.change(screen.getByLabelText('Fonte'), { target: { value: 'JetBrains Mono' } });
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Tamanho da fonte' })).getByRole('radio', { name: '14' }));
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Tamanho da tabulação' })).getByRole('radio', { name: '4' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Quebra de linha' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Ligaduras' }));
    expect(prefs()).toMatchObject({ editorFont: 'JetBrains Mono', editorFontSize: 14, tabSize: 4, editorLineHeight: 1.5, wordWrap: false, ligatures: false });
  });

  it('preferência antiga sem tema continua válida; valor inválido vira automático', async () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ editorFont: 'Menlo', editorTheme: 'inventado' }));
    open();
    const themes = await screen.findByRole('radiogroup', { name: 'Tema do código' });
    expect(within(themes).getByRole('radio', { name: /Automático/ })).toHaveAttribute('aria-checked', 'true');
    expect((screen.getByLabelText('Fonte') as HTMLSelectElement).value).toBe('Menlo');
  });
});
