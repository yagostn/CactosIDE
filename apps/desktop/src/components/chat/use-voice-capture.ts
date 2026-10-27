import { useEffect, useRef, useState } from 'react';
import { runtimeErrorMessage } from '../../lib/runtime';
import { askConfirm } from '../shared/dialogs';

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

/** Mensagem acionável para cada código de erro do reconhecimento de voz do WebView. */
export function speechErrorMessage(code: string | undefined): string {
  const local = 'Para não depender do sistema, configure o motor local (whisper.cpp) em Configurações → Voz e Mídia.';
  switch (code) {
    case 'not-allowed':
      return `O sistema negou o microfone ou o reconhecimento de voz. Libere a Cactos IDE em Ajustes do Sistema → Privacidade e Segurança → Microfone (e Reconhecimento de Voz). ${local}`;
    case 'service-not-allowed':
      return `O reconhecimento de voz do sistema está desligado. No macOS ative em Ajustes do Sistema → Teclado → Ditado. ${local}`;
    case 'network':
      return `O reconhecimento de voz do sistema precisa de internet e não conseguiu conectar. ${local}`;
    case 'no-speech':
      return 'Nenhuma fala foi detectada. Fale mais perto do microfone e tente de novo.';
    case 'audio-capture':
      return 'Nenhum microfone foi encontrado ou ele está em uso por outro app. Confira o dispositivo em Configurações → Voz e Mídia.';
    case 'language-not-supported':
      return `O idioma não é suportado pelo reconhecimento do sistema. ${local}`;
    default:
      return `O reconhecimento de voz do WebView falhou${code ? ` (${code})` : ''}. ${local}`;
  }
}

/** Captura de voz do composer (lógica preservada do Chat anterior): consentimento, SpeechRecognition ou aviso de indisponibilidade. */
export function useVoiceCapture(prompt: string, setPrompt: (value: string) => void, setError: (message: string) => void) {
  const [isRecording, setIsRecording] = useState(false);
  const speechRecognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(
    () => () => {
      speechRecognitionRef.current?.stop();
    },
    [],
  );

  const start = async () => {
    let hasConsent = false;
    try { hasConsent = localStorage.getItem(VOICE_CONSENT_KEY) === 'accepted'; } catch { hasConsent = false; }
    if (!hasConsent) {
      hasConsent = await askConfirm({ title: 'Usar transcrição de voz?', description: 'A transcrição usa o motor de voz disponível no WebView/sistema. Dependendo da plataforma, o áudio pode ser processado pelo provedor do sistema; a Cactos não enviará esse áudio ao próprio servidor.', confirmLabel: 'Continuar' });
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
        recognition.onerror = (event) => { setIsRecording(false); speechRecognitionRef.current = null; setError(speechErrorMessage((event as Event & { error?: string }).error)); };
        recognition.onend = () => { setIsRecording(false); speechRecognitionRef.current = null; };
        speechRecognitionRef.current = recognition;
        recognition.start();
        setIsRecording(true);
        return;
      }
      setError('Este WebView não oferece reconhecimento de voz. O microfone não grava nem envia áudio: o Chat só aceita texto e esta instalação ainda não tem um motor de transcrição configurado.');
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
    setIsRecording(false);
  };

  return { isRecording, toggle: () => (isRecording ? cancel() : void start()) };
}
