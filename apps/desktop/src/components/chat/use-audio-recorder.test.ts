import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ open: vi.fn(), stop: vi.fn(), feed: null as null | ((chunk: Float32Array) => void) }));
vi.mock('../../lib/audio-capture', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/audio-capture')>()), openMicrophone: mocks.open }));

import { MicrophoneError } from '../../lib/audio-capture';
import { MAX_RECORDING_SECONDS, useAudioRecorder } from './use-audio-recorder';

const tone = (seconds: number, rate: number) => new Float32Array(Math.round(seconds * rate)).fill(0.3);

describe('gravador de voz (WAV 16 kHz)', () => {
  beforeEach(() => {
    mocks.stop.mockReset();
    mocks.open.mockReset();
    mocks.open.mockImplementation(async (_device: string, onSamples: (chunk: Float32Array) => void) => {
      mocks.feed = onSamples;
      return { sampleRate: 48000, stop: mocks.stop };
    });
  });
  afterEach(() => vi.useRealTimers());

  it('grava, mede o nível e devolve um WAV 16 kHz com a duração certa', async () => {
    const { result } = renderHook(() => useAudioRecorder());
    let problem: string | null = 'x';
    await act(async () => { problem = await result.current.start('mic-1'); });
    expect(problem).toBeNull();
    expect(mocks.open).toHaveBeenCalledWith('mic-1', expect.any(Function));
    expect(result.current.state).toBe('recording');
    act(() => mocks.feed?.(tone(1, 48000)));
    expect(result.current.level).toBeGreaterThan(0.5);
    act(() => mocks.feed?.(tone(1, 48000)));
    let wav: Uint8Array | null = null;
    act(() => { wav = result.current.stop(); });
    expect(wav).not.toBeNull();
    const bytes = wav as unknown as Uint8Array;
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
    expect(new DataView(bytes.buffer).getUint32(24, true)).toBe(16000);
    expect(Math.abs(bytes.length - (44 + 2 * 16000 * 2))).toBeLessThan(8);
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe('idle');
    expect(result.current.level).toBe(0);
  });

  it('toque acidental (< 250 ms) e gravação sem áudio não geram arquivo', async () => {
    const { result } = renderHook(() => useAudioRecorder());
    await act(async () => { await result.current.start(''); });
    act(() => mocks.feed?.(tone(0.1, 48000)));
    let wav: Uint8Array | null = new Uint8Array(1);
    act(() => { wav = result.current.stop(); });
    expect(wav).toBeNull();
    await act(async () => { await result.current.start(''); });
    act(() => { wav = result.current.stop(); });
    expect(wav).toBeNull();
  });

  it('cancelar descarta o áudio e libera o microfone', async () => {
    const { result } = renderHook(() => useAudioRecorder());
    await act(async () => { await result.current.start(''); });
    act(() => mocks.feed?.(tone(1, 48000)));
    act(() => result.current.cancel());
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe('idle');
    let wav: Uint8Array | null = new Uint8Array(1);
    act(() => { wav = result.current.stop(); });
    expect(wav).toBeNull();
  });

  it('permissão negada vira mensagem e o estado volta a ocioso; não abre duas vezes', async () => {
    mocks.open.mockRejectedValueOnce(new MicrophoneError('Permissão negada.', 'denied'));
    const { result } = renderHook(() => useAudioRecorder());
    let problem: string | null = null;
    await act(async () => { problem = await result.current.start(''); });
    expect(problem).toBe('Permissão negada.');
    expect(result.current.state).toBe('idle');
    await act(async () => { await result.current.start(''); });
    await act(async () => { await result.current.start(''); });
    expect(mocks.open).toHaveBeenCalledTimes(2); // 1 falha + 1 sucesso; a terceira chamada é ignorada
  });

  it('desmontar o componente libera o microfone', async () => {
    const { result, unmount } = renderHook(() => useAudioRecorder());
    await act(async () => { await result.current.start(''); });
    unmount();
    expect(mocks.stop).toHaveBeenCalledTimes(1);
  });

  it('avisa quando a gravação chega ao limite de duração', async () => {
    vi.useFakeTimers();
    const onLimit = vi.fn();
    const { result } = renderHook(() => useAudioRecorder(onLimit));
    await act(async () => { await result.current.start(''); });
    act(() => { vi.advanceTimersByTime((MAX_RECORDING_SECONDS + 1) * 1000); });
    expect(onLimit).toHaveBeenCalled();
    expect(result.current.seconds).toBeGreaterThanOrEqual(MAX_RECORDING_SECONDS);
  });
});
