import { ArrowUpRight, Reply, X } from 'lucide-react';
import { replyPreview } from '../../lib/chat-reply';

/** Cartão de citação: acima do campo de texto (com fechar) e dentro da pergunta enviada. */
export function ReplyQuote({ author, text, onJump, onCancel }: { author: string; text: string; onJump?: () => void; onCancel?: () => void }) {
  return (
    <div className="chat-reply">
      <Reply size={14} aria-hidden />
      <span className="chat-reply-label">{onCancel ? 'Respondendo a' : 'Em resposta a'} <strong>{author}</strong></span>
      <span className="chat-reply-text">{replyPreview(text)}</span>
      {onJump && <button type="button" aria-label="Ir para a mensagem original" title="Ir para a mensagem" onClick={onJump}><ArrowUpRight size={14} aria-hidden /></button>}
      {onCancel && <button type="button" aria-label="Cancelar resposta" title="Cancelar resposta" onClick={onCancel}><X size={14} aria-hidden /></button>}
    </div>
  );
}
