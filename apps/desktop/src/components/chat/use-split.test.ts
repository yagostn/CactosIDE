import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useSplit } from './use-split';

const askConfirm = vi.fn();
vi.mock('../shared/dialogs', () => ({ askConfirm: (...args: unknown[]) => askConfirm(...args) }));

describe('fechar o painel dividido', () => {
  it('pede confirmação quando há arquivo não salvo', async () => {
    const { result } = renderHook(() => useSplit());
    await act(() => result.current.toggle());
    act(() => result.current.setDirty(true));
    askConfirm.mockResolvedValueOnce(false);
    await act(() => result.current.toggle());
    expect(result.current.split).toBe(true);
    askConfirm.mockResolvedValueOnce(true);
    await act(() => result.current.toggle());
    expect(result.current.split).toBe(false);
    expect(askConfirm).toHaveBeenCalledTimes(2);
  });
});
