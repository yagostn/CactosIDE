import { useCallback, useEffect, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { AudioLines, Camera, FileText, ImagePlus, Loader2, Mic, Monitor, Paperclip, Send, Square, SquareDashedMousePointer, X } from 'lucide-react';
import { imagesFromTransfer, type MediaFile } from '../../lib/media';
import type { CaptureMode } from '../../lib/media-settings';
import { matchesShortcut, shortcutKeyCode, formatShortcut } from '../../lib/shortcut';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem } from '../shared/Menu';
import { MediaChip } from './MediaChip';
import type { MediaNotice } from './use-media-attachments';
import { useComposerDrop } from './use-composer-drop';
import { useMediaSettings } from './use-media-settings';
import type { VoiceState } from './use-voice-message';

export type ChatAttachment = { path: string; content: string };

export type ComposerVoice = {
  state: VoiceState;
  level: number;
  seconds: number;
  pushToTalk: boolean;
  onToggle: () => void;
  onPressStart: () => void;
  onPressEnd: () => void;
  onCancel: () => void;
};

export type ComposerMedia = {
  items: MediaFile[];
  busy: boolean;
  notice: MediaNotice | null;
  onRemove: (path: string) => void;
  onOpen: (file: MediaFile) => void;
  onDismissNotice: () => void;
  onPasteFiles: (files: File[]) => void;
  onDropPaths: (paths: string[]) => void;
  onUnsupported: (message: string) => void;
  onPickImages: () => void;
  onCapture: (mode: CaptureMode) => void;
};

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  onAttach: () => void;
  voice: ComposerVoice;
  media: ComposerMedia;
  running: boolean;
  canSend: boolean;
  disabledReason: string | null;
  enterSends: boolean;
  attachments: ChatAttachment[];
  onRemoveAttachment: (path: string) => void;
  agentPicker: ReactNode;
  modelPicker: ReactNode;
  autoFocus?: boolean;
};

const MAX_HEIGHT = 200;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Composer: texto, anexos (arquivo do projeto, imagem, captura de tela, colar, arrastar) e mensagem por voz. */
export function ChatComposer({ value, onChange, onSubmit, onStop, onAttach, voice, media, running, canSend, disabledReason, enterSends, attachments, onRemoveAttachment, agentPicker, modelPicker, autoFocus }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, MAX_HEIGHT)}px`;
  }, [value]);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);

  const { onPasteFiles, onDropPaths, onUnsupported } = media;
  const stableDropPaths = useCallback((paths: string[]) => onDropPaths(paths), [onDropPaths]);
  const stableUnsupported = useCallback((message: string) => onUnsupported(message), [onUnsupported]);
  const { over, dragProps } = useComposerDrop(formRef, { onFiles: onPasteFiles, onPaths: stableDropPaths, onUnsupported: stableUnsupported });

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (canSend) onSubmit();
  };
  const mediaSettings = useMediaSettings();
  const voiceShortcut = mediaSettings.voice.enabled ? mediaSettings.voice.shortcut : '';
  /** Atalho para falar (configurável em Voz e Mídia) com o foco na caixa de mensagem. */
  const onVoiceKey = (event: React.KeyboardEvent): boolean => {
    if (!voiceShortcut) return false;
    if (event.type === 'keyup') {
      if (!voice.pushToTalk || event.nativeEvent.code !== shortcutKeyCode(voiceShortcut)) return false;
      voice.onPressEnd();
      return true;
    }
    if (!matchesShortcut(event.nativeEvent, voiceShortcut)) return false;
    event.preventDefault();
    if (event.repeat) return true;
    if (voice.pushToTalk) voice.onPressStart(); else voice.onToggle();
    return true;
  };
  const recording = voice.state === 'recording';
  const transcribing = voice.state === 'transcribing';
  const starting = voice.state === 'starting';

  return (
    <form ref={formRef} className="chat-composer" data-dragging={over || undefined} onSubmit={submit} aria-label="Enviar mensagem" {...dragProps}>
      {over && <div className="chat-drop-hint" role="status">Solte as imagens para anexar</div>}
      {(attachments.length > 0 || media.items.length > 0) && (
        <div className="chat-attachments">
          {media.items.map((file) => <MediaChip key={file.path} file={file} onOpen={media.onOpen} onRemove={() => media.onRemove(file.path)} />)}
          {attachments.map((attachment) => (
            <span className="chat-attachment-chip" key={attachment.path}>
              {attachment.path}
              <button type="button" onClick={() => onRemoveAttachment(attachment.path)} aria-label={`Remover anexo ${attachment.path}`}>×</button>
            </span>
          ))}
        </div>
      )}
      {media.notice && (
        <p className="chat-media-notice" role={media.notice.kind === 'error' ? 'alert' : 'status'} data-kind={media.notice.kind}>
          <span>{media.notice.text}</span>
          <button type="button" aria-label="Dispensar aviso" onClick={media.onDismissNotice}><X size={12} aria-hidden /></button>
        </p>
      )}
      <textarea
        ref={ref}
        value={value}
        rows={1}
        aria-label="Mensagem"
        placeholder="Descreva a tarefa ou faça uma pergunta…"
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          const files = imagesFromTransfer(event.clipboardData);
          if (files.length === 0) return; // texto comum segue o fluxo normal
          event.preventDefault();
          media.onPasteFiles(files);
        }}
        onKeyUp={(event) => { onVoiceKey(event); }}
        onKeyDown={(event) => {
          if (onVoiceKey(event)) return;
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          const modified = event.metaKey || event.ctrlKey;
          if (enterSends ? !event.shiftKey : modified) { event.preventDefault(); submit(); }
        }}
      />
      <div className="chat-composer-bar">
        <Menu
          label="Anexar"
          placement="top"
          width={260}
          anchorSelector=".chat-composer"
          trigger={({ open, toggle, ref: triggerRef, menuId }) => (
            <button ref={triggerRef} type="button" className="cx-icon-button cx-icon-button--sm" aria-label="Anexar" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} title="Anexar arquivo, imagem ou captura de tela" onClick={toggle}>
              {media.busy ? <Loader2 size={15} className="fr-spin" aria-hidden /> : <Paperclip size={15} aria-hidden />}
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuItem icon={<FileText size={14} />} onSelect={() => { close(); onAttach(); }}>Arquivo do projeto</MenuItem>
              <MenuItem icon={<ImagePlus size={14} />} onSelect={() => { close(); media.onPickImages(); }}>Imagem do computador…</MenuItem>
              <MenuItem icon={<SquareDashedMousePointer size={14} />} onSelect={() => { close(); media.onCapture('region'); }}>Captura de tela: selecionar região</MenuItem>
              <MenuItem icon={<Camera size={14} />} onSelect={() => { close(); media.onCapture('window'); }}>Captura de tela: janela</MenuItem>
              <MenuItem icon={<Monitor size={14} />} onSelect={() => { close(); media.onCapture('screen'); }}>Captura de tela: tela inteira</MenuItem>
            </>
          )}
        </Menu>
        {agentPicker}
        {modelPicker}
        <span className="ds-spacer" />
        {disabledReason && <span className="chat-composer-note" role="status">{disabledReason}</span>}
        {recording && (
          <span className="chat-voice-meter" role="status" aria-label={`Gravando ${clock(voice.seconds)}`}>
            <AudioLines size={13} aria-hidden />
            <span className="chat-voice-level" aria-hidden><i style={{ width: `${Math.round(voice.level * 100)}%` }} /></span>
            <span>{clock(voice.seconds)}</span>
          </span>
        )}
        {transcribing && <span className="chat-voice-meter" role="status"><Loader2 size={13} className="fr-spin" aria-hidden /> Transcrevendo…</span>}
        {recording && !voice.pushToTalk && <button type="button" className="chat-voice-cancel" onClick={voice.onCancel} aria-label="Descartar gravação">Descartar</button>}
        <IconButton
          label={recording ? (voice.pushToTalk ? 'Solte para transcrever' : 'Parar e transcrever') : transcribing ? 'Transcrevendo' : `${voice.pushToTalk ? 'Segure para falar' : 'Gravar mensagem de voz'}${voiceShortcut ? ` (${formatShortcut(voiceShortcut)})` : ''}`}
          size="sm"
          active={recording}
          disabled={transcribing || starting}
          onClick={voice.pushToTalk ? undefined : voice.onToggle}
          onPointerDown={voice.pushToTalk ? voice.onPressStart : undefined}
          onPointerUp={voice.pushToTalk ? voice.onPressEnd : undefined}
          onPointerLeave={voice.pushToTalk ? voice.onPressEnd : undefined}
        >
          {recording ? <Square size={13} aria-hidden /> : transcribing || starting ? <Loader2 size={14} className="fr-spin" aria-hidden /> : <Mic size={15} aria-hidden />}
        </IconButton>
        {running ? (
          <button type="button" className="chat-send chat-send--stop" aria-label="Parar agente" title="Parar agente" onClick={onStop}><Square size={13} aria-hidden /></button>
        ) : (
          <button type="submit" className="chat-send" aria-label="Enviar" title={enterSends ? 'Enviar (Enter)' : 'Enviar (⌘/Ctrl+Enter)'} disabled={!canSend}><Send size={14} aria-hidden /></button>
        )}
      </div>
    </form>
  );
}
