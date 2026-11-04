import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAuthCache, useAgentAuth } from './use-agent-auth';

const mocks = vi.hoisted(() => ({ checkAgentAuth: vi.fn() }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true, checkAgentAuth: mocks.checkAgentAuth }));

describe('useAgentAuth', () => {
  beforeEach(() => {
    resetAuthCache();
    mocks.checkAgentAuth.mockReset();
    mocks.checkAgentAuth.mockImplementation(async (id: string) => (id === 'claude' ? 'authenticated' : 'not-confirmed'));
  });

  it('verifica uma CLI por vez e guarda o resultado em cache (sem repetir ao renderizar de novo)', async () => {
    const { result, rerender } = renderHook(({ ids }) => useAgentAuth(ids, true), { initialProps: { ids: ['claude', 'codex'] } });
    await waitFor(() => expect(result.current.auth).toEqual({ claude: 'authenticated', codex: 'not-confirmed' }));
    expect(mocks.checkAgentAuth.mock.calls.map((call) => call[0])).toEqual(['claude', 'codex']);
    rerender({ ids: ['codex', 'claude'] });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(mocks.checkAgentAuth).toHaveBeenCalledTimes(2);
  });

  it('não consulta nada quando desativado (host remoto) nem sem agentes instalados', async () => {
    renderHook(() => useAgentAuth(['claude'], false));
    renderHook(() => useAgentAuth([], true));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(mocks.checkAgentAuth).not.toHaveBeenCalled();
  });

  it('falha ao consultar não vira "autenticação necessária": o estado continua desconhecido', async () => {
    mocks.checkAgentAuth.mockRejectedValue(new Error('timeout'));
    const { result } = renderHook(() => useAgentAuth(['claude'], true));
    await waitFor(() => expect(mocks.checkAgentAuth).toHaveBeenCalledTimes(1));
    expect(result.current.auth).toEqual({});
  });

  it('atualizar descarta o cache e consulta de novo', async () => {
    const { result } = renderHook(() => useAgentAuth(['claude'], true));
    await waitFor(() => expect(result.current.auth.claude).toBe('authenticated'));
    act(() => result.current.recheck());
    await waitFor(() => expect(mocks.checkAgentAuth).toHaveBeenCalledTimes(2));
  });

  it('desmontar no meio cancela: a CLI seguinte não é consultada e nada é atualizado depois', async () => {
    let release: (value: string) => void = () => undefined;
    mocks.checkAgentAuth.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const { unmount } = renderHook(() => useAgentAuth(['claude', 'codex'], true));
    await waitFor(() => expect(mocks.checkAgentAuth).toHaveBeenCalledTimes(1));
    unmount();
    release('authenticated');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(mocks.checkAgentAuth).toHaveBeenCalledTimes(1);
  });
});
