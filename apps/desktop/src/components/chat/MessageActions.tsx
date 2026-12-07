import { useState } from 'react';
import { Check, Copy, History, Reply } from 'lucide-react';

const clock = (at: number) => new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Copiar, responder, horário e (nas perguntas) voltar os arquivos ao ponto anterior. */
export function MessageActions({ text, at, onReply, onRestore }: { text: string; at?: number; onReply: () => void; onRestore?: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="chat-actions">
      <button type="button" aria-label={copied ? 'Mensagem copiada' : 'Copiar mensagem'} title="Copiar" onClick={() => void copy()}>{copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}</button>
      <button type="button" aria-label="Responder" title="Responder" onClick={onReply}><Reply size={14} aria-hidden /></button>
      {at ? <time dateTime={new Date(at).toISOString()}>{clock(at)}</time> : null}
      {onRestore && <button type="button" aria-label="Restaurar arquivos para antes desta mensagem" title="Restaurar arquivos para antes desta mensagem" onClick={onRestore}><History size={14} aria-hidden /></button>}
    </div>
  );
}
