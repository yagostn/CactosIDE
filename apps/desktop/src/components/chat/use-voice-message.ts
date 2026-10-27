import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { detectTranscriber, detectTranscriberModel, mediaDelete, mediaTranscribe, saveMediaBytes } from '../../lib/media';
import { readMediaSettings, writeMediaSettings, type MediaSettings } from '../../lib/media-settings';
import { runtimeErrorMessage } from '../../lib/runtime';
import { clearHud, publishHud } from '../../lib/voice-hud';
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

/** Motor efetivo: local quando configurado (offline, o mais confiável); ditado do WebView só se for pedido ou não houver outro. */
export function pickEngine(settings: MediaSettings, webSpeechAvailable: boolean): VoiceEngine {
  const localReady = Boolean(settings.transcriber.executable && settings.transcriber.model);
  if (settings.voice.engine === 'local') return 'local';
  if (settings.voice.engine === 'web-speech') return 'web-speech';
  return localReady ? 'local' : webSpeechAvailable ? 'web-speech' : 'none';
}

/**
 * Mensagem por voz: grava, transcreve e coloca o texto na caixa de mensagem (para revisar antes de enviar, a menos que
 * "enviar automaticamente" esteja ligado). Motor local (whisper.cpp, offline) quando configurado ou encontrado no
 * computador; senão o ditado do WebView; senão avisa — nunca finge que transcreveu e nunca envia áudio a um agente.
 * Enquanto grava/transcreve, a pílula flutuante "Ouvindo" mostra o estado em qualquer tela.
 */
export function useVoiceMessage({ prompt, setPrompt, setError, projectPath, onAutoSend }: Options) {
  const settings = useMediaSettings();
  const dictation = useVoiceCapture(prompt, setPrompt, setError);
  const [transcribing, setTranscribing] = useState(false);
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const recorder = useAudioRecorder(() => void finish());
  const hudOwner = useId();

  const engine: VoiceEngine = pickEngine(settings, hasWebSpeech());

  async function consent(current: VoiceEngine): Promise<boolean> {
    let ok = false;
    try { ok = localStorage.getItem(VOICE_CONSENT_KEY) === 'accepted'; } catch { ok = false; }
    if (ok) return true;
    ok = await askConfirm({
      title: 'Usar o microfone?',
      description: current === 'local'
        ? 'O áudio é gravado em um arquivo local, transcrito no seu computador pelo motor configurado e apagado em seguida (a menos que você peça para mantê-lo). Nada é enviado à internet.'
        : 'A transcrição usa o motor de voz do WebView/sistema. Dependendo da plataforma, o áudio pode ser processado pelo sistema operacional ou por um serviço do fabricante.',
      confirmLabel: 'Usar microfone',
    });
    if (ok) { try { localStorage.setItem(VOICE_CONSENT_KEY, 'accepted'); } catch { /* opcional */ } }
    return ok;
  }

  /** Sem motor local configurado, procura um já instalado (whisper-cli + modelo) e o salva: falar funciona sem passar pelas Configurações. */
  async function autoConfigure(): Promise<MediaSettings> {
    const current = readMediaSettings();
    if (current.voice.engine === 'web-speech' || (current.transcriber.executable && current.transcriber.model)) return current;
    const [executable, model] = await Promise.all([
      current.transcriber.executable ? Promise.resolve(current.transcriber.executable) : detectTranscriber().catch(() => null),
      current.transcriber.model ? Promise.resolve(current.transcriber.model) : detectTranscriberModel().catch(() => null),
    ]);
    if (!executable || !model) return current;
    const next = { ...current, transcriber: { executable, model } };
    writeMediaSettings(next);
    return next;
  }

  const begin = useCallback(async () => {
    const cfg = await autoConfigure();
    const chosen = pickEngine(cfg, hasWebSpeech());
    if (!cfg.voice.enabled) return setError('O microfone está desativado em Configurações → Voz e Mídia.');
    if (chosen === 'none') return setError('Nenhum motor de transcrição disponível: este WebView não tem reconhecimento de voz. Configure um motor local (whisper.cpp) em Configurações → Voz e Mídia.');
    if (!(await consent(chosen))) return;
    setError('');
    if (chosen === 'web-speech') return dictation.toggle();
    if (!cfg.transcriber.executable || !cfg.transcriber.model) return setError('Configure o executável e o modelo do motor local em Configurações → Voz e Mídia.');
    if (!microphoneSupported()) return setError('Este ambiente não oferece captura de áudio.');
    const problem = await recorder.start(cfg.voice.deviceId);
    if (problem) setError(problem);
  }, [dictation, recorder, setError]);

  async function finish() {
    const cfg = readMediaSettings();
    const wav = recorder.stop();
    if (!wav) return setError('Nenhum áudio foi captado. Fale por mais tempo ou verifique o microfone.');
    setTranscribing(true);
    let saved: Awaited<ReturnType<typeof saveMediaBytes>> | null = null;
    try {
      saved = await saveMediaBytes(wav, 'voz', { projectPath, settings: cfg });
      const text = await mediaTranscribe(saved.path, cfg.voice.language, cfg.transcriber.executable, cfg.transcriber.model);
      const joined = [promptRef.current.trim(), text].filter(Boolean).join(' ');
      setPrompt(joined);
      if (cfg.voice.autoSend) onAutoSend?.(joined);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível transcrever o áudio.'));
    } finally {
      if (saved && !cfg.voice.keepRecordings) void mediaDelete(saved.path).catch(() => undefined);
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

  // Pílula flutuante "Ouvindo": publicada enquanto este hook grava/transcreve e limpa ao terminar ou desmontar.
  const actions = useRef({ stop: () => undefined as void, cancel: () => undefined as void });
  actions.current = { stop: () => pressEnd(), cancel };
  useEffect(() => {
    if (state === 'idle') return clearHud(hudOwner);
    publishHud({ owner: hudOwner, phase: state, level: recorder.level, seconds: recorder.seconds, pushToTalk: settings.voice.pushToTalk, onStop: () => actions.current.stop(), onCancel: () => actions.current.cancel() });
  }, [state, recorder.level, recorder.seconds, settings.voice.pushToTalk, hudOwner]);
  useEffect(() => () => clearHud(hudOwner), [hudOwner]);

  return { state, engine, level: recorder.level, seconds: recorder.seconds, toggle, pressStart, pressEnd, cancel };
}
