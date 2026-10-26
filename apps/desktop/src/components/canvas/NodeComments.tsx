import { useState } from 'react';
import { Trash2 } from 'lucide-react';

export type NodeComment = { id: string; text: string; at: string; author: string };

export const MAX_COMMENT = 1000;
export const MAX_COMMENTS_PER_NODE = 100;

export function parseComments(value: unknown): NodeComment[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is NodeComment => typeof item === 'object' && item !== null && typeof (item as NodeComment).id === 'string' && typeof (item as NodeComment).text === 'string')
    .slice(0, MAX_COMMENTS_PER_NODE)
    .map((item) => ({ id: item.id, text: item.text.slice(0, MAX_COMMENT), at: typeof item.at === 'string' ? item.at : '', author: typeof item.author === 'string' ? item.author : 'Você' }));
}

/** Comentários locais de um painel: anotação para o usuário; nunca é enviada a agentes ou provedores. */
export function NodeComments({ comments, onChange }: { comments: NodeComment[]; onChange: (next: NodeComment[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const text = draft.trim();
    if (!text || comments.length >= MAX_COMMENTS_PER_NODE) return;
    onChange([...comments, { id: crypto.randomUUID(), text: text.slice(0, MAX_COMMENT), at: new Date().toISOString(), author: 'Você' }]);
    setDraft('');
  };
  return (
    <div className="cv-comments" role="dialog" aria-label="Comentários do painel">
      <p className="cv-comments-note">Anotações locais. Não são enviadas a nenhum agente.</p>
      <ul>
        {comments.length === 0 && <li className="cv-comments-empty">Nenhum comentário.</li>}
        {comments.map((comment) => (
          <li key={comment.id}>
            <div><strong>{comment.author}</strong><time dateTime={comment.at}>{comment.at ? new Date(comment.at).toLocaleString('pt-BR') : ''}</time><button type="button" aria-label="Excluir comentário" onClick={() => onChange(comments.filter((item) => item.id !== comment.id))}><Trash2 size={12} aria-hidden /></button></div>
            <p>{comment.text}</p>
          </li>
        ))}
      </ul>
      <form onSubmit={(event) => { event.preventDefault(); add(); }}>
        <textarea aria-label="Novo comentário" value={draft} rows={2} maxLength={MAX_COMMENT} placeholder="Escreva um comentário…" onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); add(); } event.stopPropagation(); }} />
        <button type="submit" className="cx-button cx-button--sm cx-button--primary" disabled={!draft.trim()}>Comentar</button>
      </form>
    </div>
  );
}
