import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFERENCES_STORAGE_KEY } from '../../lib/preferences-storage';
import { SettingsPage } from './SettingsPage';

const mocks = vi.hoisted(() => ({ detectAgents: vi.fn(), detect: vi.fn() }));
vi.mock('../../startup/setup-service', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../startup/setup-service')>()), detectAgentsProgressively: mocks.detect }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, detectAgents: mocks.detectAgents, listSshConnections: vi.fn(async () => []) }));

const prefs = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}');
const open = (category: 'agents' | 'chat') => render(<SettingsPage projectPath="/work/p" dirtyFileCount={0} initialCategory={category} onBack={vi.fn()} onOpenTaskHub={vi.fn()} />);
const adapter = (id: string, name: string, installed: boolean) => ({ id, provider: id, displayName: name, executable: id, installed, version: installed ? '1.2.3' : null, capabilities: [], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' });

describe('Configurações › Agentes e Chat', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('copilot', 'GitHub Copilot CLI', false)]);
    mocks.detect.mockImplementation(async (ids: string[], onResult: (p: unknown) => void) => { for (const id of ids) onResult({ agent: { id, name: id, path: id === 'claude' ? '/bin/claude' : null, version: id === 'claude' ? '1.2.3' : null, detected: id === 'claude', status: 'detected', compatibility: 'x' }, elapsedMs: 1, cached: false }); return { firstMs: 1, totalMs: 1 }; });
  });

  it('lista os agentes com a detecção real e sem inventar autenticação', async () => {
    open('agents');
    const installed = within(await screen.findByRole('list', { name: 'Agentes instalados' }));
    expect(await installed.findByText('Claude Code')).toBeInTheDocument();
    expect(installed.queryByText('GitHub Copilot CLI')).not.toBeInTheDocument();
    const available = within(screen.getByRole('list', { name: 'Agentes disponíveis para instalar' }));
    expect(available.getByText('GitHub Copilot CLI')).toBeInTheDocument();
  });

  it('a tecla de envio do Chat é configurável', async () => {
    open('chat');
    const toggle = await screen.findByRole('switch', { name: 'Enter envia a mensagem' });
    fireEvent.click(toggle);
    expect(prefs().chatEnterSends).toBe(false);
  });
});
