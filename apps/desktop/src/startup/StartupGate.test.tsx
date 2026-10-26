import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RUNTIME_TIMEOUT_MS, StartupGate, buildDiagnostics, withTimeout } from './StartupGate';

const mocks = vi.hoisted(() => ({ initializeRuntime: vi.fn() }));
vi.mock('../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/runtime')>()), isTauriRuntime: true, initializeRuntime: mocks.initializeRuntime }));
vi.mock('./boot-log', () => ({ bootMark: vi.fn() }));

describe('StartupGate / splash', () => {
  beforeEach(() => { mocks.initializeRuntime.mockReset(); });
  afterEach(() => vi.useRealTimers());

  it('mostra a splash com rótulo real e libera a interface quando o runtime inicializa', async () => {
    let resolve!: () => void;
    mocks.initializeRuntime.mockReturnValue(new Promise<void>((done) => { resolve = done; }));
    render(<StartupGate><p>interface</p></StartupGate>);
    expect(screen.getByRole('status', { name: 'Carregando a Cactos IDE' })).toHaveTextContent('Inicializando ambiente…');
    expect(screen.queryByText('interface')).not.toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
    await act(async () => resolve());
    expect(await screen.findByText('interface')).toBeInTheDocument();
  });

  it('falha de inicialização vira erro recuperável com detalhes sem segredos e nova tentativa', async () => {
    mocks.initializeRuntime.mockRejectedValueOnce(new Error('banco bloqueado')).mockResolvedValueOnce(undefined);
    render(<StartupGate><p>interface</p></StartupGate>);
    expect(await screen.findByRole('alert')).toHaveTextContent('banco bloqueado');
    fireEvent.click(screen.getByRole('button', { name: 'Ver detalhes' }));
    expect(screen.getByText(/Erro: banco bloqueado/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('interface')).toBeInTheDocument();
    expect(mocks.initializeRuntime).toHaveBeenCalledTimes(2);
  });

  it('não fica preso para sempre: timeout rejeita e libera o retry', async () => {
    vi.useFakeTimers();
    const pending = withTimeout(new Promise<void>(() => undefined), RUNTIME_TIMEOUT_MS, 'sem resposta');
    const assertion = expect(pending).rejects.toThrow('sem resposta');
    await vi.advanceTimersByTimeAsync(RUNTIME_TIMEOUT_MS + 1);
    await assertion;
  });

  it('o diagnóstico lista apenas build, sistema, Tauri e erro', () => {
    const text = buildDiagnostics('falha');
    expect(text.split('\n')).toHaveLength(4);
    expect(text).not.toMatch(/token|senha|password|secret/i);
  });
});
