import { useEffect, useRef, useState } from 'react';
import { NodeResizer, NodeToolbar, Position, type NodeProps } from '@xyflow/react';
import { AlignCenter, AlignLeft, AlignRight, Bold } from 'lucide-react';
import { IconButton } from '../../shared/IconButton';
import { useCanvasActions } from '../CanvasContext';
import { PANEL_META } from '../model/canvas-model';

export const TEXT_COLORS: Array<{ id: string; label: string; value: string }> = [
  { id: 'default', label: 'Padrão', value: 'var(--ds-text)' },
  { id: 'muted', label: 'Suave', value: 'var(--ds-text-secondary)' },
  { id: 'accent', label: 'Verde Cactos', value: 'var(--ds-accent)' },
  { id: 'warning', label: 'Atenção', value: 'var(--ds-warning)' },
  { id: 'danger', label: 'Vermelho', value: 'var(--ds-danger)' },
];
export const TEXT_SIZES = [12, 14, 18, 24, 32, 48] as const;
export type TextAlign = 'left' | 'center' | 'right';

const asSize = (value: unknown): number => (typeof value === 'number' && (TEXT_SIZES as readonly number[]).includes(value) ? value : 18);
const asAlign = (value: unknown): TextAlign => (value === 'center' || value === 'right' ? value : 'left');
const asColor = (value: unknown): string => (TEXT_COLORS.some((color) => color.id === value) ? String(value) : 'default');

/** Texto livre: anotação solta no quadro (diferente do Bloco de notas). Clique duplo edita; Esc/clicar fora confirma. */
export function TextNode({ id, data, selected }: NodeProps) {
  const actions = useCanvasActions();
  const text = typeof data.text === 'string' ? data.text : '';
  const size = asSize(data.fontSize);
  const bold = data.bold === true;
  const align = asAlign(data.align);
  const colorId = asColor(data.color);
  const [editing, setEditing] = useState(Boolean(data.editing) || text === '');
  const [draft, setDraft] = useState(text);
  const area = useRef<HTMLTextAreaElement>(null);
  const single = Boolean(selected) && actions.selectedCount === 1;

  useEffect(() => {
    if (editing) {
      setDraft(text);
      area.current?.focus();
      area.current?.select();
    }
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const next = draft.trim() === '' ? '' : draft;
    if (next === '' && text === '') {
      actions.removeNode(id); // texto vazio não deixa painel órfão
      return;
    }
    if (next !== text) actions.updateNode(id, { data: { text: next, editing: false } });
  };
  const style = (patch: Record<string, unknown>) => actions.updateNode(id, { data: patch });
  const color = TEXT_COLORS.find((item) => item.id === colorId)!.value;
  const meta = PANEL_META.text;

  return (
    <div className="cv-text" data-selected={selected || undefined} style={{ color, fontSize: size, fontWeight: bold ? 700 : 400, textAlign: align }}>
      <NodeResizer isVisible={Boolean(selected)} minWidth={meta.minWidth} minHeight={meta.minHeight} onResizeEnd={() => actions.commit()} lineClassName="cv-resize-line" handleClassName="cv-resize-handle" />
      <NodeToolbar isVisible={single && !editing} position={Position.Top} offset={8}>
        <div role="toolbar" aria-label="Formatação do texto" className="cv-toolbar-inner">
          {TEXT_SIZES.map((option) => (
            <button key={option} type="button" className="cv-chip-btn" aria-pressed={size === option} onClick={() => style({ fontSize: option })}>{option}</button>
          ))}
          <span className="cv-toolbar-sep" />
          <IconButton label="Negrito" size="sm" active={bold} aria-pressed={bold} onClick={() => style({ bold: !bold })}><Bold size={14} aria-hidden /></IconButton>
          <IconButton label="Alinhar à esquerda" size="sm" active={align === 'left'} onClick={() => style({ align: 'left' })}><AlignLeft size={14} aria-hidden /></IconButton>
          <IconButton label="Centralizar" size="sm" active={align === 'center'} onClick={() => style({ align: 'center' })}><AlignCenter size={14} aria-hidden /></IconButton>
          <IconButton label="Alinhar à direita" size="sm" active={align === 'right'} onClick={() => style({ align: 'right' })}><AlignRight size={14} aria-hidden /></IconButton>
          <span className="cv-toolbar-sep" />
          {TEXT_COLORS.map((option) => (
            <button key={option.id} type="button" className="cv-swatch" aria-label={`Cor ${option.label}`} aria-pressed={colorId === option.id} style={{ background: option.value }} onClick={() => style({ color: option.id })} />
          ))}
          <span className="cv-toolbar-sep" />
          <IconButton label="Excluir texto" size="sm" onClick={() => actions.removeNode(id)}>×</IconButton>
        </div>
      </NodeToolbar>
      {editing ? (
        <textarea
          ref={area}
          className="cv-text-edit nodrag nowheel"
          aria-label="Editar texto"
          value={draft}
          style={{ fontSize: size, fontWeight: bold ? 700 : 400, textAlign: align, color }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Escape') commit();
          }}
        />
      ) : (
        <div className="cv-text-view" onDoubleClick={() => setEditing(true)} title="Duplo clique para editar">{text}</div>
      )}
    </div>
  );
}
