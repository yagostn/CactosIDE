import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { configuredGlobalCwd } from '../global-terminal/GlobalTerminalWindow';
import { SettingsPage } from './SettingsPage';

const mocks = vi.hoisted(() => ({ listDirectory: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), listDirectory: mocks.listDirectory }));

const open = () => render(<SettingsPage projectPath={null} dirtyFileCount={0} initialCategory="terminal" onBack={vi.fn()} onOpenTaskHub={vi.fn()} />);

describe('Configurações → Terminal → diretório inicial do terminal global', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.listDirectory.mockReset();
  });

  it('valida a pasta antes de salvar e a terminal global passa a usá-la', async () => {
    mocks.listDirectory.mockResolvedValue([]);
    open();
    const field = await screen.findByLabelText('Diretório inicial do terminal global');
    fireEvent.change(field, { target: { value: '  /Users/qa/work  ' } });
    fireEvent.blur(field);
    await waitFor(() => expect(configuredGlobalCwd()).toBe('/Users/qa/work'));
    expect(mocks.listDirectory).toHaveBeenCalledWith('/Users/qa/work', '');
    expect(await screen.findByText(/Salvo. Vale na próxima/)).toBeInTheDocument();
  });

  it('rejeita pasta inexistente sem alterar a preferência e permite limpar', async () => {
    mocks.listDirectory.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('A pasta não existe.'));
    open();
    const field = await screen.findByLabelText('Diretório inicial do terminal global');
    fireEvent.change(field, { target: { value: '/ok' } });
    fireEvent.blur(field);
    await waitFor(() => expect(configuredGlobalCwd()).toBe('/ok'));
    fireEvent.change(field, { target: { value: '/nao/existe' } });
    fireEvent.blur(field);
    expect(await screen.findByRole('alert')).toHaveTextContent('não existe');
    expect(configuredGlobalCwd()).toBe('/ok');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    await waitFor(() => expect(configuredGlobalCwd()).toBeNull());
  });
});
