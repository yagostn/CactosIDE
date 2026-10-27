/** Captura de microfone para amostras PCM (Float32 mono). Sem MediaRecorder: o formato final é WAV 16 kHz em qualquer sistema. */

export type CaptureHandle = { sampleRate: number; stop: () => void };

export class MicrophoneError extends Error {
  constructor(message: string, readonly code: 'denied' | 'not-found' | 'unsupported' | 'busy' | 'unknown') {
    super(message);
  }
}

export function describeMicrophoneError(error: unknown): MicrophoneError {
  if (error instanceof MicrophoneError) return error;
  const name = typeof error === 'object' && error && 'name' in error ? String((error as { name: unknown }).name) : '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return new MicrophoneError('O acesso ao microfone foi negado. Libere a permissão do microfone para a Cactos IDE nas configurações de privacidade do sistema e tente de novo.', 'denied');
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return new MicrophoneError('Nenhum microfone foi encontrado (ou o dispositivo escolhido não existe mais). Escolha outro em Configurações → Voz e Mídia.', 'not-found');
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return new MicrophoneError('O microfone está em uso por outro aplicativo ou não pôde ser aberto.', 'busy');
  }
  return new MicrophoneError(error instanceof Error ? error.message : 'Não foi possível acessar o microfone.', 'unknown');
}

export const microphoneSupported = () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && typeof AudioContext !== 'undefined';

/** Abre o microfone (o sistema pede a permissão na primeira vez) e entrega blocos de amostras até `stop()`. */
export async function openMicrophone(deviceId: string, onSamples: (chunk: Float32Array) => void): Promise<CaptureHandle> {
  if (!microphoneSupported()) throw new MicrophoneError('Este ambiente não oferece captura de áudio.', 'unsupported');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
  } catch (error) {
    throw describeMicrophoneError(error);
  }
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  // ScriptProcessor é descontinuado, mas funciona em todos os WebViews alvo sem exigir módulo de worklet (CSP).
  const processor = context.createScriptProcessor(4096, 1, 1);
  processor.onaudioprocess = (event) => onSamples(new Float32Array(event.inputBuffer.getChannelData(0)));
  const mute = context.createGain();
  mute.gain.value = 0; // o processador precisa estar ligado ao destino, mas nada deve soar nos alto-falantes
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  let stopped = false;
  return {
    sampleRate: context.sampleRate,
    stop: () => {
      if (stopped) return;
      stopped = true;
      processor.onaudioprocess = null;
      source.disconnect();
      processor.disconnect();
      mute.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => undefined);
    },
  };
}

export type AudioInput = { deviceId: string; label: string };

/** Dispositivos de entrada. Os nomes só aparecem depois que o usuário concedeu a permissão do microfone. */
export async function listAudioInputs(): Promise<AudioInput[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((device) => device.kind === 'audioinput' && device.deviceId)
    .map((device, index) => ({ deviceId: device.deviceId, label: device.label || `Microfone ${index + 1}` }));
}

/** "granted" | "denied" | "prompt" | "unknown" (o WebView pode não expor a Permissions API para microfone). */
export async function microphonePermission(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return status.state;
  } catch {
    return 'unknown';
  }
}
