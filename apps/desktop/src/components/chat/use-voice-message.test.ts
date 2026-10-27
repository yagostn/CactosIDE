import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeMediaSettings, writeMediaSettings, type MediaSettings } from '../../lib/media-settings';

const mocks = vi.hoisted(() => ({
  recorder: { state: 'idle' as 'idle' | 'starting' | 'recording', level: 0, seconds: 0, start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
  dictation: { isRecording: false, toggle: vi.fn() },
  confirm: vi.fn(), save: vi.fn(), transcribe: vi.fn(), del: vi.fn(), supported: { value: true },
}));
vi.mock('./use-audio-recorder', () => ({ useAudioRecorder: () => mocks.recorder }));
vi.mock('./use-voice-capture', async (importOriginal) => ({ ...(await importOriginal<typeof import('./use-voice-capture')>()), useVoiceCapture: () => mocks.dictation }));
vi.mock('../shared/dialogs', () => ({ askConfirm: mocks.confirm }));
vi.mock('../../lib/audio-capture', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/audio-capture')>()), microphoneSupported: () => mocks.supported.value }));
vi.mock('../../lib/media', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/media')>()), saveMediaBytes: mocks.save, mediaTranscribe: mocks.transcribe, mediaDelete: mocks.del }));

import { useVoiceMessage } from './use-voice-message';

const LOCAL: Partial<MediaSettings> = { transcriber: { executable: 'whisper-cli', model: '/m/ggml-base.bin' }, voice: { ...normalizeMediaSettings({}).voice, engine: 'local', language: 'pt-BR', deviceId: 'mic-9' } };
const setup = (settings: Partial<MediaSettings> = LOCAL, prompt = 'olá') => {
  writeMediaSettings(normalizeMediaSettings(settings));
  const setPrompt = vi.fn();
  const setError = vi.fn();
  const onAutoSend = vi.fn();
  const view = renderHook(() => useVoiceMessage({ prompt, setPrompt, setError, projectPath: '/work/app', onAutoSend }));
  return { ...view, setPrompt, setError, onAutoSend };
};

describe('mensagem de voz (grava → transcreve → texto para revisar)', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.assign(mocks.recorder, { state: 'idle', level: 0, seconds: 0 });
    mocks.recorder.start.mockReset().mockResolvedValue(null);
    mocks.recorder.stop.mockReset();
    mocks.recorder.cancel.mockReset();
    mocks.dictation.toggle.mockReset();
    mocks.dictation.isRecording = false;
    mocks.confirm.mockReset().mockResolvedValue(true);
    mocks.save.mockReset().mockResolvedValue({ path: '/m/voz-1.wav', name: 'voz-1.wav', mime: 'audio/wav', kind: 'audio', size: 99 });
    mocks.transcribe.mockReset().mockResolvedValue('abrir o arquivo principal');
    mocks.del.mockReset().mockResolvedValue(true);
    mocks.supported.value = true;
  });

  it('sem motor local e sem ditado do WebView: explica o que configurar e não grava nem pede consentimento', async () => {
    const { result, setError } = setup({}, '');
    expect(result.current.engine).toBe('none');
    await act(async () => { result.current.toggle(); });
    expect(setError).toHaveBeenCalledWith(expect.stringMatching(/Nenhum motor de transcrição disponível.*whisper\.cpp.*Voz e Mídia/));
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.recorder.start).not.toHaveBeenCalled();
  });

  it('microfone desligado nas configurações bloqueia tudo', async () => {
    const { result, setError } = setup({ ...LOCAL, voice: { ...normalizeMediaSettings({}).voice, engine: 'local', enabled: false } });
    await act(async () => { result.current.toggle(); });
    expect(setError).toHaveBeenCalledWith(expect.stringContaining('desativado em Configurações → Voz e Mídia'));
    expect(mocks.recorder.start).not.toHaveBeenCalled();
  });

  it('motor local: pede consentimento uma vez, grava no dispositivo escolhido, transcreve e APAGA o áudio', async () => {
    const { result, rerender, setPrompt, setError } = setup();
    expect(result.current.engine).toBe('local');
    await act(async () => { result.current.toggle(); });
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Usar o microfone?', description: expect.stringContaining('Nada é enviado à internet') }));
    expect(mocks.recorder.start).toHaveBeenCalledWith('mic-9');
    mocks.recorder.state = 'recording';
    rerender();
    expect(result.current.state).toBe('recording');
    mocks.recorder.stop.mockReturnValue(new Uint8Array([1, 2, 3]));
    await act(async () => { result.current.toggle(); });
    expect(mocks.save).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]), 'voz', expect.objectContaining({ projectPath: '/work/app' }));
    expect(mocks.transcribe).toHaveBeenCalledWith('/m/voz-1.wav', 'pt-BR', 'whisper-cli', '/m/ggml-base.bin');
    expect(setPrompt).toHaveBeenCalledWith('olá abrir o arquivo principal'); // acrescenta ao texto, para o usuário revisar
    expect(mocks.del).toHaveBeenCalledWith('/m/voz-1.wav');
    expect(setError.mock.calls.filter(([message]) => message)).toEqual([]); // só limpou o erro anterior
    // segundo uso: o consentimento já foi dado
    mocks.recorder.state = 'idle';
    rerender();
    await act(async () => { result.current.toggle(); });
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
  });

  it('recusar o consentimento não abre o microfone', async () => {
    mocks.confirm.mockResolvedValue(false);
    const { result } = setup();
    await act(async () => { result.current.toggle(); });
    expect(mocks.recorder.start).not.toHaveBeenCalled();
  });

  it('manter gravações preserva o arquivo; enviar automaticamente chama o envio com o texto final', async () => {
    localStorage.setItem('cactos-ide.voice-consent.v1', 'accepted');
    const { result, rerender, onAutoSend } = setup({ ...LOCAL, voice: { ...normalizeMediaSettings({}).voice, engine: 'local', keepRecordings: true, autoSend: true } }, '');
    await act(async () => { result.current.toggle(); });
    mocks.recorder.state = 'recording';
    rerender();
    mocks.recorder.stop.mockReturnValue(new Uint8Array([1]));
    await act(async () => { result.current.toggle(); });
    expect(mocks.del).not.toHaveBeenCalled();
    expect(onAutoSend).toHaveBeenCalledWith('abrir o arquivo principal');
  });

  it('falha na transcrição mostra o motivo, não envia nada e ainda apaga o áudio', async () => {
    localStorage.setItem('cactos-ide.voice-consent.v1', 'accepted');
    mocks.transcribe.mockRejectedValue(new Error('o motor de transcrição falhou: modelo corrompido'));
    const { result, rerender, setPrompt, setError, onAutoSend } = setup();
    await act(async () => { result.current.toggle(); });
    mocks.recorder.state = 'recording';
    rerender();
    mocks.recorder.stop.mockReturnValue(new Uint8Array([1]));
    await act(async () => { result.current.toggle(); });
    expect(setError).toHaveBeenCalledWith(expect.stringContaining('modelo corrompido'));
    expect(setPrompt).not.toHaveBeenCalled();
    expect(onAutoSend).not.toHaveBeenCalled();
    expect(mocks.del).toHaveBeenCalledWith('/m/voz-1.wav');
  });

  it('parar sem ter captado áudio avisa em vez de transcrever o nada', async () => {
    localStorage.setItem('cactos-ide.voice-consent.v1', 'accepted');
    const { result, rerender, setError } = setup();
    await act(async () => { result.current.toggle(); });
    mocks.recorder.state = 'recording';
    rerender();
    mocks.recorder.stop.mockReturnValue(null);
    await act(async () => { result.current.toggle(); });
    expect(setError).toHaveBeenCalledWith(expect.stringContaining('Nenhum áudio foi captado'));
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('erro ao abrir o microfone (permissão) é repassado como mensagem', async () => {
    localStorage.setItem('cactos-ide.voice-consent.v1', 'accepted');
    mocks.recorder.start.mockResolvedValue('O acesso ao microfone foi negado.');
    const { result, setError } = setup();
    await act(async () => { result.current.toggle(); });
    expect(setError).toHaveBeenCalledWith('O acesso ao microfone foi negado.');
  });

  it('push-to-talk: grava ao pressionar e transcreve ao soltar', async () => {
    localStorage.setItem('cactos-ide.voice-consent.v1', 'accepted');
    const { result, rerender } = setup({ ...LOCAL, voice: { ...normalizeMediaSettings({}).voice, engine: 'local', pushToTalk: true } });
    await act(async () => { result.current.pressStart(); });
    expect(mocks.recorder.start).toHaveBeenCalledTimes(1);
    mocks.recorder.state = 'recording';
    rerender();
    mocks.recorder.stop.mockReturnValue(new Uint8Array([1]));
    await act(async () => { result.current.pressEnd(); });
    expect(mocks.transcribe).toHaveBeenCalledTimes(1);
  });

  it('modo automático usa o ditado do WebView quando não há motor local e ele existe', async () => {
    vi.stubGlobal('webkitSpeechRecognition', class {});
    localStorage.setItem('cactos-ide.voice-consent.v1', 'accepted');
    const { result } = setup({});
    expect(result.current.engine).toBe('web-speech');
    await act(async () => { result.current.toggle(); });
    expect(mocks.dictation.toggle).toHaveBeenCalled();
    expect(mocks.recorder.start).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

import { speechErrorMessage } from './use-voice-capture';
describe('mensagens de erro do ditado do WebView', () => {
  it('cada código explica o que fazer e aponta o motor local', () => {
    expect(speechErrorMessage('not-allowed')).toMatch(/Privacidade e Segurança → Microfone/);
    expect(speechErrorMessage('service-not-allowed')).toMatch(/Ditado/);
    expect(speechErrorMessage('network')).toMatch(/internet/);
    expect(speechErrorMessage('no-speech')).toMatch(/Nenhuma fala/);
    expect(speechErrorMessage('audio-capture')).toMatch(/microfone/);
    expect(speechErrorMessage('xyz')).toMatch(/\(xyz\).*whisper\.cpp/);
    expect(speechErrorMessage(undefined)).toMatch(/whisper\.cpp/);
  });
});
