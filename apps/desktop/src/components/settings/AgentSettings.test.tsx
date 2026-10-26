import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFERENCES_STORAGE_KEY } from '../../lib/preferences-storage';
import { SettingsPage } from './SettingsPage';

const mocks = vi.hoisted(() => ({ detectAgents: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, detectAgents: mocks.detectAgents, listSshConnections: vi.fn(async () => []) }));

const prefs = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}');
const open = (category: 'agents' | 'chat') => render(<SettingsPage projectPath="/work/p" dirtyFileCount={0} initialCategory={category} onBack={vi.fn()} onOpenTaskHub={vi.fn()} />);
const adapter = (id: string, name: string, installed: boolean) => ({ id, provider: id, displayName: name, executable: id, installed, version: installed ? '1.2.3' : null, capabilities: [], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' });

describe('Configurações › Agentes e Chat', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('gemini', 'Gemini CLI', false)]);
  });

  it('mostra ícone, fornecedor, CLI, versão e status real de cada agente, sem inventar autenticação', async () => {
    open('agents');
    const claude = (await screen.findByText('Claude Code')).closest('.settings-agent-row') as HTMLElement;
    expect(within(claude).getByRole('img', { name: 'Claude Code' })).toBeInTheDocument();
    expect(within(claude).getByText('Detectado')).toBeInTheDocument();
    expect(claude).toHaveTextContent('1.2.3');
    expect(claude).toHaveTextContent('Autenticação não verificada pela Cactos');
    const gemini = screen.getByText('Gemini CLI').closest('.settings-agent-row') as HTMLElement;
    expect(within(gemini).getByText('Não instalado')).toBeInTheDocument();
  });

  it('o padrão é somente leitura e escrita no projeto exige confirmação explícita', async () => {
    open('agents');
    const group = await screen.findByRole('radiogroup', { name: 'Permissão padrão' });
    expect(within(group).getByRole('radio', { name: 'Somente leitura' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(group).getByRole('radio', { name: 'Escrita no projeto' }));
    const dialog = await screen.findByRole('dialog', { name: 'Permitir escrita no projeto?' });
    expect(prefs().agentSandbox).toBe('read-only');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(prefs().agentSandbox ?? 'read-only').toBe('read-only');
    fireEvent.click(within(group).getByRole('radio', { name: 'Escrita no projeto' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Permitir escrita' }));
    expect(prefs().agentSandbox).toBe('workspace-write');
    fireEvent.click(within(group).getByRole('radio', { name: 'Somente leitura' }));
    expect(prefs().agentSandbox).toBe('read-only');
  });

  it('a tecla de envio do Chat é configurável', async () => {
    open('chat');
    const toggle = await screen.findByRole('switch', { name: 'Enter envia a mensagem' });
    fireEvent.click(toggle);
    expect(prefs().chatEnterSends).toBe(false);
  });
});
