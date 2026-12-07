import { useState } from 'react';
import { ChevronDown, ChevronUp, CornerDownRight, ImageIcon, ListEnd, X } from 'lucide-react';

export type QueueItem = { id: string; text: string; images: number };

/** Mensagens escritas enquanto o agente trabalha; saem em ordem quando ele termina. */
export function MessageQueue({ items, running, onSend, onRemove }: { items: QueueItem[]; running: boolean; onSend: (id: string) => void; onRemove: (id: string) => void }) {
  const [open, setOpen] = useState(true);
  if (items.length === 0) return null;
  return (
    <section className="chat-queue" aria-label="Fila de mensagens">
      <button type="button" className="chat-queue-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Na fila <small>{items.length}</small>{open ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
      </button>
      {open && (
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <ListEnd size={14} aria-hidden />
              <span title={item.text}>{item.text}</span>
              {item.images > 0 && <small aria-label={`${item.images} imagem(ns)`}><ImageIcon size={13} aria-hidden />{item.images}</small>}
              <button type="button" className="chat-queue-send" title={running ? 'Interrompe o agente e envia esta mensagem agora, na mesma conversa' : 'Enviar agora'} onClick={() => onSend(item.id)}>
                <CornerDownRight size={13} aria-hidden />{running ? 'Orientar' : 'Enviar'}
              </button>
              <button type="button" className="chat-queue-remove" aria-label="Remover da fila" title="Remover da fila" onClick={() => onRemove(item.id)}><X size={13} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
