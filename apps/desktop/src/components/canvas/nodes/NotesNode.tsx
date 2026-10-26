import { useEffect, useRef, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Copy, Download, NotebookPen } from 'lucide-react';
import { runtimeErrorMessage } from '../../../lib/runtime';
import { MenuItem } from '../../shared/Menu';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { useCanvasActions } from '../CanvasContext';
import { exportText } from '../canvas-backend';
import { parseComments } from '../NodeComments';

const AUTOSAVE_MS = 500;
export const MAX_NOTE_CHARS = 200_000;

/**
 * Bloco de notas: documento em painel, com salvamento automático por canvas. O desfazer/refazer de
 * digitação é o do próprio campo de texto (⌘/Ctrl+Z com o foco nele); o do Canvas cuida de mover,
 * criar e excluir painéis.
 */
export function NotesNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  const saved = typeof data.text === 'string' ? data.text : typeof data.content === 'string' ? data.content : '';
  const [text, setText] = useState(saved);
  const [state, setState] = useState<'saved' | 'dirty' | 'error'>('saved');
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const latest = useRef(text);
  const title = String(data.title ?? 'Bloco de notas');

  // Mudança externa (desfazer do canvas, recarregar) atualiza o campo sem sobrescrever edição em andamento.
  useEffect(() => {
    if (state === 'saved' && saved !== latest.current) {
      latest.current = saved;
      setText(saved);
    }
  }, [saved, state]);

  const flush = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    if (latest.current === saved && state === 'saved') return;
    actions.updateNode(id, { data: { text: latest.current } }, { history: false });
    setState('saved');
  };
  useEffect(() => () => { if (timer.current) { window.clearTimeout(timer.current); actions.updateNode(id, { data: { text: latest.current } }, { history: false }); } }, []);

  const onChange = (value: string) => {
    const next = value.slice(0, MAX_NOTE_CHARS);
    latest.current = next;
    setText(next);
    setState('dirty');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, AUTOSAVE_MS);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(latest.current);
      setMessage('Texto copiado.');
    } catch {
      setMessage('Não foi possível copiar.');
    }
  };
  const exportFile = async () => {
    try {
      const done = await exportText(latest.current, `${title.replace(/[^\p{L}\p{N}_ -]/gu, '').trim() || 'nota'}.md`);
      setMessage(done ? 'Exportado.' : null);
    } catch (caught) {
      setMessage(runtimeErrorMessage(caught, 'Não foi possível exportar.'));
    }
  };

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return (
    <CanvasNodeFrame
      id={id}
      kind="note"
      title={title}
      selected={Boolean(selected)}
      icon={<NotebookPen size={14} />}
      comments={parseComments(data.comments)}
      status={state === 'dirty' ? 'salvando…' : state === 'error' ? 'erro ao salvar' : 'salvo'}
      menu={(close) => (
        <>
          <MenuItem icon={<Copy size={14} />} onSelect={() => { close(); void copy(); }}>Copiar texto</MenuItem>
          <MenuItem icon={<Download size={14} />} onSelect={() => { close(); void exportFile(); }}>Exportar como .md…</MenuItem>
        </>
      )}
    >
      <div className="cv-notes">
        <textarea
          aria-label={`Texto de ${title}`}
          value={text}
          spellCheck
          placeholder="Escreva suas anotações…"
          onChange={(event) => onChange(event.target.value)}
          onBlur={flush}
          onKeyDown={(event) => event.stopPropagation()}
        />
        <footer><span>{words} palavra{words === 1 ? '' : 's'} · {text.length.toLocaleString('pt-BR')} caracteres</span>{message && <span role="status">{message}</span>}</footer>
      </div>
    </CanvasNodeFrame>
  );
}
