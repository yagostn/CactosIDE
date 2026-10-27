import { act, renderHook, render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeMediaSettings, readMediaSettings, writeMediaSettings } from '../../lib/media-settings';
import { clearHud, getHud, publishHud } from '../../lib/voice-hud';

const mocks = vi.hoisted(() => ({
  recorder: { state: 'idle' as 'idle' | 'starting' | 'recording', level: 0, seconds: 0, start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
  dictation: { isRecording: false, toggle: vi.fn() },
  detectExe: vi.fn(), detectModel: vi.fn(),
}));
vi.mock('./use-audio-recorder', () => ({ useAudioRecorder: () => mocks.recorder }));
vi.mock('./use-voice-capture', async (importOriginal) => ({ ...(await importOriginal<typeof import('./use-voice-capture')>()), useVoiceCapture: () => mocks.dictation }));
vi.mock('../shared/dialogs', () => ({ askConfirm: vi.fn().mockResolvedValue(true) }));
vi.mock('../../lib/audio-capture', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/audio-capture')>()), microphoneSupported: () => true }));
vi.mock('../../lib/media', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/media')>()), detectTranscriber: mocks.detectExe, detectTranscriberModel: mocks.detectModel }));

import { VoiceHud } from '../shared/VoiceHud';
import { pickEngine, useVoiceMessage } from './use-voice-message';

const setup = (settings: Parameters<typeof normalizeMediaSettings>[0] = {}) => {
  writeMediaSettings(normalizeMediaSettings(settings));
  const setError = vi.fn();
  const view = renderHook(() => useVoiceMessage({ prompt: '', setPrompt: vi.fn(), setError, projectPath: null }));
  return { ...view, setError };
};

describe('motor local descoberto sozinho e pílula "Ouvindo"', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.assign(mocks.recorder, { state: 'idle', level: 0, seconds: 0 });
    mocks.recorder.start.mockReset().mockResolvedValue(null);
    mocks.detectExe.mockReset().mockResolvedValue('/opt/homebrew/bin/whisper-cli');
    mocks.detectModel.mockReset().mockResolvedValue('/Users/a/Library/Application Support/Cactos IDE/models/ggml-base.bin');
  });

  it('escolha do motor: local configurado vence o ditado do sistema; ditado só se pedido ou único', () => {
    const base = normalizeMediaSettings({});
    const local = { ...base, transcriber: { executable: 'whisper-cli', model: '/m.bin' } };
    expect(pickEngine(local, true)).toBe('local');
    expect(pickEngine(base, true)).toBe('web-speech');
    expect(pickEngine(base, false)).toBe('none');
    expect(pickEngine({ ...local, voice: { ...local.voice, engine: 'web-speech' } }, true)).toBe('web-speech');
  });

  it('sem nada configurado, falar procura whisper-cli + modelo instalados, salva e grava com o microfone (sem ditado do sistema)', async () => {
    const { result } = setup({});
    await act(async () => { result.current.toggle(); });
    expect(mocks.detectExe).toHaveBeenCalled();
    expect(readMediaSettings().transcriber).toEqual({ executable: '/opt/homebrew/bin/whisper-cli', model: '/Users/a/Library/Application Support/Cactos IDE/models/ggml-base.bin' });
    expect(mocks.recorder.start).toHaveBeenCalledTimes(1);
    expect(mocks.dictation.toggle).not.toHaveBeenCalled();
  });

  it('achou o motor mas não o modelo: não inventa nada e explica', async () => {
    mocks.detectModel.mockResolvedValue(null);
    const { result, setError } = setup({});
    await act(async () => { result.current.toggle(); });
    expect(readMediaSettings().transcriber).toEqual({ executable: '', model: '' });
    expect(mocks.recorder.start).not.toHaveBeenCalled();
    expect(setError).toHaveBeenCalledWith(expect.stringMatching(/whisper\.cpp/));
  });

  it('quem escolheu o ditado do sistema não é redirecionado para o motor local', async () => {
    const { result } = setup({ voice: { engine: 'web-speech' } });
    await act(async () => { result.current.toggle(); });
    expect(mocks.detectExe).not.toHaveBeenCalled();
    expect(mocks.recorder.start).not.toHaveBeenCalled();
  });

  it('a pílula aparece enquanto grava, tem parar e descartar, e some ao terminar', () => {
    const stop = vi.fn(); const cancel = vi.fn();
    render(<VoiceHud />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    act(() => publishHud({ owner: 'a', phase: 'recording', level: 0.5, seconds: 65, pushToTalk: false, onStop: stop, onCancel: cancel }));
    expect(screen.getByRole('status')).toHaveTextContent('Ouvindo');
    expect(screen.getByRole('status')).toHaveTextContent('1:05');
    fireEvent.click(screen.getByRole('button', { name: 'Parar e transcrever' }));
    fireEvent.click(screen.getByRole('button', { name: 'Descartar gravação' }));
    expect(stop).toHaveBeenCalled(); expect(cancel).toHaveBeenCalled();
    act(() => publishHud({ owner: 'a', phase: 'transcribing', level: 0, seconds: 0, pushToTalk: false, onStop: stop, onCancel: cancel }));
    expect(screen.getByRole('status')).toHaveTextContent('Transcrevendo…');
    expect(screen.queryByRole('button', { name: 'Parar e transcrever' })).not.toBeInTheDocument();
    act(() => clearHud('outro'));
    expect(getHud()).not.toBeNull();
    act(() => clearHud('a'));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('gravando pelo hook publica a pílula e ela é limpa quando volta a ocioso ou desmonta', () => {
    mocks.recorder.state = 'recording'; mocks.recorder.seconds = 3;
    const { unmount } = setup({ transcriber: { executable: 'w', model: '/m.bin' }, voice: { engine: 'local' } });
    expect(getHud()).toMatchObject({ phase: 'recording', seconds: 3 });
    unmount();
    expect(getHud()).toBeNull();
  });
});
