import { AudioLines, Camera, ImagePlus, Loader2, Mic, Square } from 'lucide-react';
import { formatShortcut } from '../../lib/shortcut';
import { IconButton } from '../shared/IconButton';
import type { TerminalMedia } from './use-terminal-media';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Botões de voz e imagem do terminal (a fala e o caminho das imagens são digitados no terminal). */
export function TerminalMediaControls({ media }: { media: TerminalMedia }) {
  const { voice } = media;
  const recording = voice.state === 'recording';
  const transcribing = voice.state === 'transcribing';
  const starting = voice.state === 'starting';
  const hint = media.shortcut ? ` (${formatShortcut(media.shortcut)})` : '';
  return (
    <>
      {recording && (
        <span className="cx-terminal-voice" role="status" aria-label={`Gravando ${clock(voice.seconds)}`}>
          <AudioLines size={12} aria-hidden />
          <span className="chat-voice-level" aria-hidden><i style={{ width: `${Math.round(voice.level * 100)}%` }} /></span>
          <span>{clock(voice.seconds)}</span>
          {!media.pushToTalk && <button type="button" className="chat-voice-cancel" onClick={media.cancel} aria-label="Descartar gravação">Descartar</button>}
        </span>
      )}
      {transcribing && <span className="cx-terminal-voice" role="status"><Loader2 size={12} className="fr-spin" aria-hidden /> Transcrevendo…</span>}
      {media.voiceEnabled && (
        <IconButton
          label={`${recording ? (media.pushToTalk ? 'Solte para transcrever' : 'Parar e transcrever') : transcribing ? 'Transcrevendo' : media.pushToTalk ? 'Segure para falar' : 'Falar no terminal'}${recording || transcribing ? '' : hint}`}
          size="sm"
          active={recording}
          disabled={transcribing || starting}
          onClick={media.pushToTalk ? undefined : voice.toggle}
          onPointerDown={media.pushToTalk ? voice.pressStart : undefined}
          onPointerUp={media.pushToTalk ? voice.pressEnd : undefined}
          onPointerLeave={media.pushToTalk ? voice.pressEnd : undefined}
        >
          {recording ? <Square size={12} aria-hidden /> : transcribing || starting ? <Loader2 size={13} className="fr-spin" aria-hidden /> : <Mic size={13} aria-hidden />}
        </IconButton>
      )}
      <IconButton label="Enviar imagem (digita o caminho no terminal)" size="sm" disabled={media.busy} onClick={() => void media.pick()}>
        {media.busy ? <Loader2 size={13} className="fr-spin" aria-hidden /> : <ImagePlus size={13} aria-hidden />}
      </IconButton>
      <IconButton label="Captura de tela (digita o caminho no terminal)" size="sm" disabled={media.busy} onClick={() => void media.capture()}>
        <Camera size={13} aria-hidden />
      </IconButton>
    </>
  );
}
