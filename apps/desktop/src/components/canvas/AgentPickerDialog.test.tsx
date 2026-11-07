import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../shared/Tooltip';
import { AgentPickerDialog } from './AgentPickerDialog';

const mocks = vi.hoisted(() => ({ detectAgents: vi.fn(), detectRemoteAgents: vi.fn(), probe: vi.fn() }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), ...mocks, probeExecutable: mocks.probe }));

const adapter = (id: string, name: string, installed: boolean) => ({ id, provider: id, displayName: name, executable: id, installed, version: null, capabilities: [], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' });
const custom = (id: string, name: string, executable: string) => ({ id, name, executable, args: '', icon: { kind: 'preset', value: 'bot' } });
const store = (agents: unknown[], overrides: Record<string, unknown> = {}) => localStorage.setItem('cactos-ide.agent-settings.v1', JSON.stringify({ hosts: { local: { custom: agents, agents: overrides } } }));
const setup = (projectPath = '/work/p') => {
  const onChoose = vi.fn();
  render(<TooltipProvider><AgentPickerDialog open projectPath={projectPath} hostLabel="Local" onCancel={vi.fn()} onChoose={onChoose} onConfigure={vi.fn()} /></TooltipProvider>);
  return onChoose;
};

describe('Canvas: seletor de agentes com personalizados', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.detectAgents.mockResolvedValue([adapter('claude', 'Claude Code', true), adapter('codex', 'Codex', true)]);
    mocks.probe.mockImplementation(async (exe: string) => (exe === 'minha-ia' ? { found: true, path: '/opt/minha-ia', executable: true, version: null, checkRan: false, checkError: null } : { found: false, path: null, executable: false, version: null, checkRan: false, checkError: null }));
  });

  it('lista os personalizados instalados e habilitados e entrega o executável detectado ao Canvas', async () => {
    store([custom('custom-aaaa1111', 'Minha IA', 'minha-ia'), custom('custom-bbbb2222', 'Sumiu', 'nao-existe'), custom('custom-cccc3333', 'Desligada', 'minha-ia')], { 'custom-aaaa1111': { enabled: true }, 'custom-cccc3333': { enabled: false } });
    const onChoose = setup();
    const option = await screen.findByRole('listitem', { name: /Minha IA/ });
    expect(screen.queryByRole('listitem', { name: /Sumiu/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: /Desligada/ })).not.toBeInTheDocument();
    fireEvent.click(option);
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ id: 'custom-aaaa1111', executable: '/opt/minha-ia', installed: true }));
  });

  it('agente do catálogo desativado em Configurações não é oferecido', async () => {
    store([], { claude: { enabled: true }, codex: { enabled: false } });
    setup();
    await screen.findByRole('listitem', { name: /Claude Code/ });
    await waitFor(() => expect(screen.queryByRole('listitem', { name: /Codex/ })).not.toBeInTheDocument());
  });

  it('em projeto remoto não mistura agentes personalizados locais', async () => {
    store([custom('custom-aaaa1111', 'Minha IA', 'minha-ia')], { claude: { enabled: true } });
    mocks.detectRemoteAgents.mockResolvedValue([adapter('claude', 'Claude Code', true)]);
    setup('ssh://srv/home');
    await screen.findByRole('listitem', { name: /Claude Code/ });
    expect(screen.queryByRole('listitem', { name: /Minha IA/ })).not.toBeInTheDocument();
    expect(mocks.probe).not.toHaveBeenCalled();
  });
});
