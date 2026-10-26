import { useEffect, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { Mic, Paperclip, Send, Square } from 'lucide-react';
import { IconButton } from '../shared/IconButton';

export type ChatAttachment = { path: string; content: string };

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  onAttach: () => void;
  onToggleVoice: () => void;
  recording: boolean;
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

/** Composer minimalista: textarea que cresce, Enter/Shift+Enter conforme preferência, enviar/parar, anexos e voz. */
export function ChatComposer({ value, onChange, onSubmit, onStop, onAttach, onToggleVoice, recording, running, canSend, disabledReason, enterSends, attachments, onRemoveAttachment, agentPicker, modelPicker, autoFocus }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, MAX_HEIGHT)}px`;
  }, [value]);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (canSend) onSubmit();
  };
  return (
    <form className="chat-composer" onSubmit={submit} aria-label="Enviar mensagem">
      {attachments.length > 0 && (
        <div className="chat-attachments">
          {attachments.map((attachment) => (
            <span className="chat-attachment-chip" key={attachment.path}>
              {attachment.path}
              <button type="button" onClick={() => onRemoveAttachment(attachment.path)} aria-label={`Remover anexo ${attachment.path}`}>×</button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={ref}
        value={value}
        rows={1}
        aria-label="Mensagem"
        placeholder="Descreva a tarefa ou faça uma pergunta…"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          const modified = event.metaKey || event.ctrlKey;
          if (enterSends ? !event.shiftKey : modified) { event.preventDefault(); submit(); }
        }}
      />
      <div className="chat-composer-bar">
        <IconButton label="Anexar arquivo do projeto" size="sm" onClick={onAttach}><Paperclip size={15} aria-hidden /></IconButton>
        {agentPicker}
        {modelPicker}
        <span className="ds-spacer" />
        {disabledReason && <span className="chat-composer-note" role="status">{disabledReason}</span>}
        <IconButton label={recording ? 'Cancelar gravação' : 'Gravar mensagem'} size="sm" active={recording} onClick={onToggleVoice}>{recording ? <Square size={13} aria-hidden /> : <Mic size={15} aria-hidden />}</IconButton>
        {running ? (
          <button type="button" className="chat-send chat-send--stop" aria-label="Parar agente" title="Parar agente" onClick={onStop}><Square size={13} aria-hidden /></button>
        ) : (
          <button type="submit" className="chat-send" aria-label="Enviar" title={enterSends ? 'Enviar (Enter)' : 'Enviar (⌘/Ctrl+Enter)'} disabled={!canSend}><Send size={14} aria-hidden /></button>
        )}
      </div>
    </form>
  );
}
