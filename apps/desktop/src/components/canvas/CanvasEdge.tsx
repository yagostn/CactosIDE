import { useState } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';
import { Pencil, X } from 'lucide-react';
import { askText } from '../shared/dialogs';
import { useCanvasEdgeActions } from './CanvasEdgeContext';

/**
 * Conexão VISUAL entre painéis (organização/documentação). Não executa nada, não envia prompts, não
 * compartilha arquivos: o rótulo e a ligação são só anotação do quadro.
 */
export function CanvasEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, selected }: EdgeProps) {
  const actions = useCanvasEdgeActions();
  const [hover, setHover] = useState(false);
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const show = selected || hover;
  const text = typeof label === 'string' ? label : '';
  const edit = async () => {
    const next = await askText({ title: 'Rótulo da conexão', label: 'Rótulo (conexão visual)', description: 'Conexões são só visuais: não executam nada nem enviam dados entre painéis.', defaultValue: text });
    if (next !== null) actions.updateEdge(id, { label: next.trim().slice(0, 60) });
  };
  return (
    <g onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <BaseEdge id={id} path={path} className="cv-edge" style={{ stroke: selected ? 'var(--ds-accent)' : 'var(--ds-text-muted)', strokeWidth: selected ? 2.2 : 1.6, strokeDasharray: '6 4' }} interactionWidth={20} />
      <EdgeLabelRenderer>
        <div className="cv-edge-label nodrag nopan" style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}>
          {text && <span onDoubleClick={() => void edit()} title="Conexão visual · duplo clique edita">{text}</span>}
          {show && (
            <span className="cv-edge-actions" role="group" aria-label="Ações da conexão">
              <button type="button" aria-label="Editar rótulo da conexão" onClick={() => void edit()}><Pencil size={11} aria-hidden /></button>
              <button type="button" aria-label="Remover conexão" onClick={() => actions.removeEdges([id])}><X size={11} aria-hidden /></button>
            </span>
          )}
        </div>
      </EdgeLabelRenderer>
    </g>
  );
}
