import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeMicrophoneError, listAudioInputs, microphonePermission, microphoneSupported, MicrophoneError, openMicrophone } from './audio-capture';

const err = (name: string) => Object.assign(new Error(name), { name });

describe('captura de microfone', () => {
  it('traduz os erros do navegador para mensagens acionáveis', () => {
    expect(describeMicrophoneError(err('NotAllowedError'))).toMatchObject({ code: 'denied', message: expect.stringContaining('configurações de privacidade') });
    expect(describeMicrophoneError(err('SecurityError')).code).toBe('denied');
    expect(describeMicrophoneError(err('NotFoundError'))).toMatchObject({ code: 'not-found', message: expect.stringContaining('Nenhum microfone') });
    expect(describeMicrophoneError(err('OverconstrainedError')).code).toBe('not-found');
    expect(describeMicrophoneError(err('NotReadableError'))).toMatchObject({ code: 'busy', message: expect.stringContaining('em uso') });
    expect(describeMicrophoneError(new Error('boom'))).toMatchObject({ code: 'unknown', message: 'boom' });
    expect(describeMicrophoneError('texto')).toMatchObject({ code: 'unknown' });
    const already = new MicrophoneError('x', 'unsupported');
    expect(describeMicrophoneError(already)).toBe(already);
  });

  describe('com a API de mídia simulada', () => {
    const track = { stop: vi.fn() };
    const getUserMedia = vi.fn();
    const processor = { onaudioprocess: null as ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null, connect: vi.fn(), disconnect: vi.fn() };
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
    const close = vi.fn(async () => undefined);

    beforeEach(() => {
      [track.stop, getUserMedia, processor.connect, processor.disconnect, source.connect, source.disconnect, gain.connect, gain.disconnect, close].forEach((fn) => fn.mockClear());
      getUserMedia.mockResolvedValue({ getTracks: () => [track] });
      vi.stubGlobal('AudioContext', class { sampleRate = 48000; destination = {}; createMediaStreamSource() { return source; } createScriptProcessor() { return processor; } createGain() { return gain; } close = close; });
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia, enumerateDevices: vi.fn(async () => [{ kind: 'audioinput', deviceId: 'a', label: 'MacBook Mic' }, { kind: 'audioinput', deviceId: 'b', label: '' }, { kind: 'videoinput', deviceId: 'c', label: 'Câmera' }, { kind: 'audioinput', deviceId: '', label: 'sem id' }]) } });
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    it('abre o dispositivo escolhido, entrega os blocos, fica mudo nos alto-falantes e libera tudo ao parar (uma vez)', async () => {
      expect(microphoneSupported()).toBe(true);
      const chunks: Float32Array[] = [];
      const handle = await openMicrophone('mic-2', (chunk) => chunks.push(chunk));
      expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'mic-2' }, channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      expect(handle.sampleRate).toBe(48000);
      expect(gain.gain.value).toBe(0);
      const block = new Float32Array([0.1, 0.2]);
      processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => block } });
      expect(chunks).toHaveLength(1);
      expect(chunks[0]).not.toBe(block); // cópia: o buffer do WebAudio é reaproveitado
      handle.stop();
      handle.stop();
      expect(track.stop).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(processor.onaudioprocess).toBeNull();
    });

    it('dispositivo padrão não força deviceId; negar a permissão vira erro claro e nada fica aberto', async () => {
      await (await openMicrophone('', () => undefined)).stop();
      expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      getUserMedia.mockRejectedValueOnce(err('NotAllowedError'));
      await expect(openMicrophone('', () => undefined)).rejects.toMatchObject({ code: 'denied' });
    });

    it('lista só entradas de áudio com id, nomeando as sem rótulo', async () => {
      expect(await listAudioInputs()).toEqual([{ deviceId: 'a', label: 'MacBook Mic' }, { deviceId: 'b', label: 'Microfone 2' }]);
    });

    it('sem suporte do ambiente falha antes de pedir qualquer permissão', async () => {
      vi.stubGlobal('AudioContext', undefined);
      await expect(openMicrophone('', () => undefined)).rejects.toMatchObject({ code: 'unsupported' });
      expect(getUserMedia).not.toHaveBeenCalled();
    });

    it('estado da permissão: usa a Permissions API quando existe e "unknown" quando não', async () => {
      Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn(async () => ({ state: 'granted' })) } });
      expect(await microphonePermission()).toBe('granted');
      Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn(async () => { throw new TypeError('não suportado'); }) } });
      expect(await microphonePermission()).toBe('unknown');
    });
  });
});
