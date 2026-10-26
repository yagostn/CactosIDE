import { useEffect, useRef, useState } from 'react';
import { runtimeErrorMessage } from '../../lib/runtime';

type SpeechResultLike = { isFinal: boolean; 0?: { transcript?: string } };
type SpeechEventLike = Event & { resultIndex?: number; results: { length: number; [index: number]: SpeechResultLike } };
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechEventLike) => void) | null;
  onerror: ((event: Event) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
export const VOICE_CONSENT_KEY = 'cactos-ide.voice-consent.v1';

/** Captura de voz do composer (lógica preservada do Chat anterior): consentimento, SpeechRecognition ou aviso de indisponibilidade. */
export function useVoiceCapture(prompt: string, setPrompt: (value: string) => void, setError: (message: string) => void) {
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const speechRecognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(
    () => () => {
      speechRecognitionRef.current?.stop();
      mediaRecorderRef.current?.stop();
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const start = async () => {
    let hasConsent = false;
    try { hasConsent = localStorage.getItem(VOICE_CONSENT_KEY) === 'accepted'; } catch { hasConsent = false; }
    if (!hasConsent) {
      hasConsent = window.confirm('A transcrição usa o motor de voz disponível no WebView/sistema. Dependendo da plataforma, o áudio pode ser processado pelo provedor do sistema; a Cactos não enviará esse áudio ao próprio servidor. Deseja continuar?');
      if (hasConsent) { try { localStorage.setItem(VOICE_CONSENT_KEY, 'accepted'); } catch { /* storage opcional */ } }
    }
    if (!hasConsent) return;
    try {
      setError('');
      const browserWindow = window as unknown as { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };
      const SpeechRecognition = browserWindow.SpeechRecognition ?? browserWindow.webkitSpeechRecognition;
      if (SpeechRecognition) {
        const recognition = new SpeechRecognition();
        const initialPrompt = prompt.trim();
        const finalSegments: string[] = [];
        recognition.lang = document.documentElement.lang || 'pt-BR';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.onresult = (event) => {
          let interim = '';
          for (let index = 0; index < event.results.length; index += 1) {
            const result = event.results[index];
            const transcript = result?.[0]?.transcript?.trim() ?? '';
            if (!transcript) continue;
            if (result.isFinal) finalSegments[index] = transcript;
            else interim += `${transcript} `;
          }
          setPrompt([initialPrompt, finalSegments.filter(Boolean).join(' '), interim.trim()].filter(Boolean).join(' ').trim());
        };
        recognition.onerror = () => { setIsRecording(false); speechRecognitionRef.current = null; setError('O motor de transcrição não conseguiu processar o áudio. Revise a permissão do microfone e tente novamente.'); };
        recognition.onend = () => { setIsRecording(false); speechRecognitionRef.current = null; };
        speechRecognitionRef.current = recognition;
        recognition.start();
        setIsRecording(true);
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setError('Transcrição de voz indisponível neste ambiente. Nenhum áudio foi enviado; configure um motor de voz compatível com a IDE.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setIsRecording(false);
        setError('Áudio capturado localmente, mas nenhum motor de transcrição está configurado nesta instalação. O áudio não foi enviado para a Cactos.');
      };
      recorder.start();
      setIsRecording(true);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível acessar o microfone.'));
    }
  };

  const cancel = () => {
    if (speechRecognitionRef.current) {
      speechRecognitionRef.current.onend = null;
      speechRecognitionRef.current.stop();
      speechRecognitionRef.current = null;
      setIsRecording(false);
      return;
    }
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;
    recorder.onstop = () => {
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;
      setIsRecording(false);
    };
    recorder.stop();
  };

  return { isRecording, toggle: () => (isRecording ? cancel() : void start()) };
}
