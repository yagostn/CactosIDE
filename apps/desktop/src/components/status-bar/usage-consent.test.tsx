import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentAdapterInfo } from '@cactos-ide/shared-types';
import { TooltipProvider } from '../shared/Tooltip';
import { AgentQuotaItem } from './AgentQuotaItem';
import { fetchAgentQuota, toAgentStatus } from './status-model';
import { hasUsageConsent, readUsageConsent, setUsageConsent } from './usage-consent';

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true }));

const adapter = (id: string): AgentAdapterInfo => ({ id, provider: id, displayName: id === 'claude' ? 'Claude Code' : 'Codex CLI', executable: id, installed: true, version: '1', capabilities: [], protocol: 'x', integrationType: 'cli', detectionMethod: 'path', authenticationStatus: 'unknown', executionContext: 'local' });
const raw = { agentId: 'x', windows: [{ label: '5h', usedPercent: 6, resetsAt: null }], source: 's', observedAt: null };

describe('consentimento do uso do Claude', () => {
  beforeEach(() => { localStorage.clear(); mocks.invoke.mockReset(); });

  it('por padrão não há consentimento e o Claude NÃO é consultado (nenhum acesso à credencial)', async () => {
    expect(readUsageConsent()).toEqual({});
    expect(await fetchAgentQuota(adapter('claude'))).toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('o Codex (sem credencial) é consultado sem consentimento; o Claude só depois de ativar', async () => {
    mocks.invoke.mockResolvedValue(raw);
    expect(await fetchAgentQuota(adapter('codex'))).not.toBeNull();
    expect(mocks.invoke).toHaveBeenCalledWith('agent_usage', { agentId: 'codex', consent: false });
    setUsageConsent('claude', true);
    expect(hasUsageConsent('claude')).toBe(true);
    await fetchAgentQuota(adapter('claude'));
    expect(mocks.invoke).toHaveBeenLastCalledWith('agent_usage', { agentId: 'claude', consent: true });
    setUsageConsent('claude', false);
    expect(hasUsageConsent('claude')).toBe(false);
  });

  it('erro do backend vira mensagem legível (ex.: login expirado)', async () => {
    setUsageConsent('claude', true);
    mocks.invoke.mockRejectedValue('O login do Claude Code expirou.');
    await expect(fetchAgentQuota(adapter('claude'))).rejects.toThrow('O login do Claude Code expirou.');
  });

  it('o popover explica o que será lido, ativa e desativa', () => {
    const onRefresh = vi.fn();
    const status = toAgentStatus(adapter('claude'), 0, null);
    render(<TooltipProvider><AgentQuotaItem status={status} checkedAt={null} loading={false} onRefresh={onRefresh} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Claude Code/ }));
    expect(screen.getByText(/lê a credencial de login/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ativar uso do Claude' }));
    expect(hasUsageConsent('claude')).toBe(true);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Desativar uso do Claude' })).toBeInTheDocument();
    act(() => setUsageConsent('claude', false));
    expect(screen.getByRole('button', { name: 'Ativar uso do Claude' })).toBeInTheDocument();
  });

  it('o Codex não mostra o botão de consentimento', () => {
    render(<TooltipProvider><AgentQuotaItem status={toAgentStatus(adapter('codex'), 0, null)} checkedAt={null} loading={false} onRefresh={vi.fn()} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Codex/ }));
    expect(screen.queryByRole('button', { name: /Ativar uso/ })).not.toBeInTheDocument();
  });
});
