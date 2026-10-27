import { useCallback, useRef, useState } from 'react';
import { mediaDelete, mediaTranscribe, saveMediaBytes } from '../../lib/media';
import { runtimeErrorMessage } from '../../lib/runtime';
import { askConfirm } from '../shared/dialogs';
import { useAudioRecorder } from './use-audio-recorder';
import { useMediaSettings } from './use-media-settings';
import { useVoiceCapture, VOICE_CONSENT_KEY } from './use-voice-capture';
import { microphoneSupported } from '../../lib/audio-capture';

export type VoiceEngine = 'local' | 'web-speech' | 'none';
export type VoiceState = 'idle' | 'starting' | 'recording' | 'transcribing';

type Options = {
  prompt: string;
  setPrompt: (value: string) => void;
  setError: (message: string) => void;
  projectPath: string | null;
  /** Chamado após transcrever com "enviar automaticamente" ligado. */
  onAutoSend?: (text: string) => void;
};

const hasWebSpeech = () => typeof window !== 'undefined' && Boolean((window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition);

/**
 * Mensagem por voz: grava, transcreve e coloca o texto na caixa de mensagem (para revisar antes de enviar, a menos que
 * "enviar automaticamente" esteja ligado). Motor local (whisper.cpp, offline) quando configurado; senão o ditado do
 * WebView; senão avisa — nunca finge que transcreveu e nunca envia áudio a um agente.
 */
export function useVoiceMessage({ prompt, setPrompt, setError, projectPath, onAutoSend }: Options) {
  const settings = useMediaSettings();
  const dictation = useVoiceCapture(prompt, setPrompt, setError);
  const [transcribing, setTranscribing] = useState(false);
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const recorder = useAudioRecorder(() => void finish());

  const localReady = Boolean(settings.transcriber.executable && settings.transcriber.model);
  const engine: VoiceEngine = settings.voice.engine === 'local' ? 'local' : settings.voice.engine === 'web-speech' ? 'web-speech' : localReady ? 'local' : hasWebSpeech() ? 'web-speech' : 'none';

  async function consent(): Promise<boolean> {
    let ok = false;
    try { ok = localStorage.getItem(VOICE_CONSENT_KEY) === 'accepted'; } catch { ok = false; }
    if (ok) return true;
    ok = await askConfirm({
      title: 'Usar o microfone?',
      description: engine === 'local'
        ? 'O áudio é gravado em um arquivo local, transcrito no seu computador pelo motor configurado e apagado em seguida (a menos que você peça para mantê-lo). Nada é enviado à internet.'
        : 'A transcrição usa o motor de voz do WebView/sistema. Dependendo da plataforma, o áudio pode ser processado pelo sistema operacional ou por um serviço do fabricante.',
      confirmLabel: 'Usar microfone',
    });
    if (ok) { try { localStorage.setItem(VOICE_CONSENT_KEY, 'accepted'); } catch { /* opcional */ } }
    return ok;
  }

  const begin = useCallback(async () => {
    if (!settings.voice.enabled) return setError('O microfone está desativado em Configurações → Voz e Mídia.');
    if (engine === 'none') return setError('Nenhum motor de transcrição disponível: este WebView não tem reconhecimento de voz. Configure um motor local (whisper.cpp) em Configurações → Voz e Mídia.');
    if (!(await consent())) return;
    setError('');
    if (engine === 'web-speech') return dictation.toggle();
    if (!settings.transcriber.executable || !settings.transcriber.model) return setError('Configure o executável e o modelo do motor local em Configurações → Voz e Mídia.');
    if (!microphoneSupported()) return setError('Este ambiente não oferece captura de áudio.');
    const problem = await recorder.start(settings.voice.deviceId);
    if (problem) setError(problem);
  }, [engine, settings, dictation, recorder, setError]);

  async function finish() {
    const wav = recorder.stop();
    if (!wav) return setError('Nenhum áudio foi captado. Fale por mais tempo ou verifique o microfone.');
    setTranscribing(true);
    let saved: Awaited<ReturnType<typeof saveMediaBytes>> | null = null;
    try {
      saved = await saveMediaBytes(wav, 'voz', { projectPath, settings });
      const text = await mediaTranscribe(saved.path, settings.voice.language, settings.transcriber.executable, settings.transcriber.model);
      const joined = [promptRef.current.trim(), text].filter(Boolean).join(' ');
      setPrompt(joined);
      if (settings.voice.autoSend) onAutoSend?.(joined);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível transcrever o áudio.'));
    } finally {
      if (saved && !settings.voice.keepRecordings) void mediaDelete(saved.path).catch(() => undefined);
      setTranscribing(false);
    }
  }

  const stopLocal = useCallback(() => void finish(),
    [settings, projectPath]);

  const state: VoiceState = transcribing ? 'transcribing' : engine === 'web-speech' ? (dictation.isRecording ? 'recording' : 'idle') : recorder.state;

  /** Alternar (clique) */
  const toggle = () => {
    if (state === 'transcribing') return;
    if (state === 'recording') return engine === 'web-speech' ? dictation.toggle() : stopLocal();
    if (state === 'idle') void begin();
  };
  /** Manter pressionado (push-to-talk): grava enquanto o botão está pressionado. */
  const pressStart = () => { if (state === 'idle') void begin(); };
  const pressEnd = () => {
    if (state !== 'recording') return;
    if (engine === 'web-speech') dictation.toggle();
    else stopLocal();
  };
  const cancel = () => { if (engine === 'web-speech') { if (dictation.isRecording) dictation.toggle(); } else recorder.cancel(); };

  return { state, engine, level: recorder.level, seconds: recorder.seconds, toggle, pressStart, pressEnd, cancel };
}
