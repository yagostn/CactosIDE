import { useCallback, useEffect, useRef, useState } from 'react';
import { describeMicrophoneError, openMicrophone, type CaptureHandle } from '../../lib/audio-capture';
import { downsample, encodeWav, mergeChunks, rms } from '../../lib/wav';

export const MAX_RECORDING_SECONDS = 300;

export type RecorderState = 'idle' | 'starting' | 'recording';

/** Gravação de voz em WAV 16 kHz mono. `stop()` devolve o arquivo; `cancel()` descarta tudo. */
export function useAudioRecorder(onLimit?: () => void) {
  const [state, setState] = useState<RecorderState>('idle');
  const [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const handle = useRef<CaptureHandle | null>(null);
  const chunks = useRef<Float32Array[]>([]);
  const timer = useRef<number | null>(null);
  const startedAt = useRef(0);
  const onLimitRef = useRef(onLimit);
  onLimitRef.current = onLimit;

  const teardown = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    handle.current?.stop();
    handle.current = null;
    setState('idle');
    setLevel(0);
    setSeconds(0);
  }, []);

  useEffect(() => teardown, [teardown]);

  const start = useCallback(async (deviceId: string): Promise<string | null> => {
    if (handle.current) return null;
    setState('starting');
    chunks.current = [];
    try {
      handle.current = await openMicrophone(deviceId, (chunk) => {
        chunks.current.push(chunk);
        setLevel(rms(chunk));
      });
    } catch (error) {
      setState('idle');
      return describeMicrophoneError(error).message;
    }
    startedAt.current = Date.now();
    setState('recording');
    timer.current = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt.current) / 1000);
      setSeconds(elapsed);
      if (elapsed >= MAX_RECORDING_SECONDS) onLimitRef.current?.();
    }, 250);
    return null;
  }, []);

  /** Encerra e devolve o WAV (null se não havia áudio). */
  const stop = useCallback((): Uint8Array | null => {
    const rate = handle.current?.sampleRate ?? 0;
    const recorded = chunks.current;
    chunks.current = [];
    teardown();
    if (!rate || recorded.length === 0) return null;
    const samples = mergeChunks(recorded);
    if (samples.length < rate / 4) return null; // menos de 250 ms: toque acidental
    return encodeWav(downsample(samples, rate));
  }, [teardown]);

  const cancel = useCallback(() => {
    chunks.current = [];
    teardown();
  }, [teardown]);

  return { state, level, seconds, start, stop, cancel };
}
