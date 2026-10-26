import { useRef } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { Eraser, Hand, LayoutGrid, Maximize, MousePointer2, Paperclip, PenLine, Redo2, Settings2, Type, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { formatShortcut } from '../../lib/platform';
import { Menu } from '../shared/Menu';
import { IconButton } from '../shared/IconButton';
import { AddPanelMenu, type AddItemId } from './AddPanelMenu';
import { DEFAULT_DRAW, type DrawOptions } from './DrawingLayer';
import { STROKE_COLORS, STROKE_WIDTHS } from './nodes/DrawingNode';

export type CanvasTool = 'select' | 'hand' | 'text' | 'draw';

type Props = {
  tool: CanvasTool;
  onTool: (tool: CanvasTool) => void;
  onChoose: (id: AddItemId) => void;
  unavailable: Partial<Record<AddItemId, string>>;
  onOrganize: () => void;
  onFit: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  draw: DrawOptions;
  onDraw: (options: DrawOptions) => void;
  snapToGrid: boolean;
  minimap: boolean;
  onSettings: (patch: { snapToGrid?: boolean; minimap?: boolean }) => void;
  hasNodes: boolean;
};

/** Toolbar flutuante do Canvas (centro inferior): ferramentas, painéis, organizar, enquadrar, zoom, histórico e configurações. */
export function CanvasToolbar({ tool, onTool, onChoose, unavailable, onOrganize, onFit, onUndo, onRedo, canUndo, canRedo, draw, onDraw, snapToGrid, minimap, onSettings, hasNodes }: Props) {
  const { zoomIn, zoomOut } = useReactFlow();
  const { zoom } = useViewport();
  const rootRef = useRef<HTMLDivElement>(null);

  const tool_ = (id: CanvasTool, label: string, shortcut: string, icon: React.ReactNode) => (
    <IconButton label={label} shortcut={shortcut} size="md" active={tool === id} aria-pressed={tool === id} onClick={() => onTool(id)}>{icon}</IconButton>
  );

  return (
    <div className="cv-toolbar-wrap">
      {tool === 'draw' && (
        <div className="cv-draw-options" role="group" aria-label="Opções de desenho">
          <IconButton label="Desfazer traço" shortcut={formatShortcut('Mod', 'Z')} size="sm" disabled={!canUndo} onClick={onUndo}><Undo2 size={14} aria-hidden /></IconButton>
          <IconButton label="Refazer traço" shortcut={formatShortcut('Mod', 'Shift', 'Z')} size="sm" disabled={!canRedo} onClick={onRedo}><Redo2 size={14} aria-hidden /></IconButton>
          <span className="cv-toolbar-sep" />
          {STROKE_COLORS.map((color) => (
            <button key={color} type="button" className="cv-swatch" aria-label={`Cor ${color}`} aria-pressed={!draw.eraser && draw.color === color} style={{ background: color }} onClick={() => onDraw({ ...draw, color, eraser: false })} />
          ))}
          <span className="cv-toolbar-sep" />
          {STROKE_WIDTHS.map((width) => (
            <button key={width} type="button" className="cv-chip-btn" aria-label={`Espessura ${width}`} aria-pressed={draw.width === width} onClick={() => onDraw({ ...draw, width })}><i style={{ width: 14, height: width, background: 'currentColor', display: 'block', borderRadius: 4 }} /></button>
          ))}
          <span className="cv-toolbar-sep" />
          <button type="button" className="cv-chip-btn cv-eraser" aria-label="Borracha: apagar linhas" title="Borracha: arraste sobre as linhas para apagar" aria-pressed={draw.eraser} onClick={() => onDraw({ ...draw, eraser: !draw.eraser })}><Eraser size={14} aria-hidden /> Apagar</button>
          <button type="button" className="cv-chip-btn cv-done" aria-label="Concluir desenho" onClick={() => { onDraw(DEFAULT_DRAW); onTool('select'); }}>Concluir</button>
        </div>
      )}
      <div ref={rootRef} className="cv-toolbar" role="toolbar" aria-label="Ferramentas do Canvas">
        <AddPanelMenu onChoose={onChoose} unavailable={unavailable} />
        {tool_('select', 'Selecionar', 'V', <MousePointer2 size={16} aria-hidden />)}
        {tool_('hand', 'Mão: arrastar o canvas', 'H', <Hand size={16} aria-hidden />)}
        {tool_('text', 'Texto (clique no quadro)', 'T', <Type size={16} aria-hidden />)}
        {tool_('draw', 'Desenhar', 'D', <PenLine size={16} aria-hidden />)}
        <IconButton label="Anexar arquivo" size="md" onClick={() => onChoose('attachment')}><Paperclip size={16} aria-hidden /></IconButton>
        <span className="cv-toolbar-sep" />
        <IconButton label="Organizar painéis (desfazer disponível)" size="md" disabled={!hasNodes} onClick={onOrganize}><LayoutGrid size={16} aria-hidden /></IconButton>
        <IconButton label="Enquadrar tudo" shortcut="1" size="md" disabled={!hasNodes} onClick={onFit}><Maximize size={16} aria-hidden /></IconButton>
        <span className="cv-toolbar-sep" />
        <IconButton label="Diminuir zoom" size="md" onClick={() => void zoomOut({ duration: 120 })}><ZoomOut size={16} aria-hidden /></IconButton>
        <span className="cv-zoom" aria-label={`Zoom ${Math.round(zoom * 100)}%`}>{Math.round(zoom * 100)}%</span>
        <IconButton label="Aumentar zoom" size="md" onClick={() => void zoomIn({ duration: 120 })}><ZoomIn size={16} aria-hidden /></IconButton>
        <span className="cv-toolbar-sep" />
        <IconButton label="Desfazer" shortcut={formatShortcut('Mod', 'Z')} size="md" disabled={!canUndo} onClick={onUndo}><Undo2 size={16} aria-hidden /></IconButton>
        <IconButton label="Refazer" shortcut={formatShortcut('Mod', 'Shift', 'Z')} size="md" disabled={!canRedo} onClick={onRedo}><Redo2 size={16} aria-hidden /></IconButton>
        <Menu
          label="Configurações do Canvas"
          placement="top"
          align="end"
          width={260}
          anchorSelector=".cv-toolbar"
          trigger={({ open, toggle, ref, menuId }) => (
            <button ref={ref} type="button" className="cv-tool" aria-label="Configurações do Canvas" title="Configurações do Canvas" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggle}><Settings2 size={16} aria-hidden /></button>
          )}
        >
          {() => (
            <div className="cv-settings-menu">
              <label className="ds-checkbox"><input type="checkbox" checked={snapToGrid} onChange={(event) => onSettings({ snapToGrid: event.target.checked })} /><span>Encaixar painéis na grade</span></label>
              <label className="ds-checkbox"><input type="checkbox" checked={minimap} onChange={(event) => onSettings({ minimap: event.target.checked })} /><span>Mostrar minimapa</span></label>
              <p className="cx-hint">Atalhos: rolar = mover · {formatShortcut('Mod', 'rolar')} ou pinça = zoom · mão (H) ou espaço + arrastar = mover · Shift = seleção múltipla · Delete = excluir.</p>
            </div>
          )}
        </Menu>
      </div>
    </div>
  );
}
