import { useEffect, useRef, useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { LayoutGrid, Plus, ScanSearch, Trash2 } from 'lucide-react';
import type { PanelKind } from '@cactos-ide/shared-types';

export function CanvasToolbar({
  selectedCount,
  onAdd,
  onAutoLayout,
  onDeleteSelected,
}: {
  selectedCount: number;
  onAdd: (kind: PanelKind) => void;
  onAutoLayout: () => void;
  onDeleteSelected: () => void;
}) {
  const { fitView } = useReactFlow();
  const [menuOpen, setMenuOpen] = useState(false);
  const panelTypes: Array<{ kind: PanelKind; title: string }> = [
    { kind: 'agent', title: 'Agente' },
    { kind: 'terminal', title: 'Terminal' },
    { kind: 'editor', title: 'Editor' },
    { kind: 'git', title: 'Git' },
    { kind: 'browser', title: 'Browser' },
    { kind: 'note', title: 'Nota' },
    { kind: 'tasks', title: 'Tarefas' },
  ];

  return (
    <div className="relative flex h-9 items-center gap-1 rounded-lg border border-border bg-surface/95 p-1 shadow-lg backdrop-blur">
      <button
        onClick={() => setMenuOpen((open) => !open)}
        aria-label="Adicionar painel ao canvas"
        title="Adicionar painel"
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
      >
        <Plus className="size-4" />
      </button>
      <span className="mx-0.5 h-5 w-px bg-border" />
      <button
        onClick={onAutoLayout}
        aria-label="Organizar painéis"
        title="Organizar painéis"
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
      >
        <LayoutGrid className="size-3.5" />
      </button>
      <button
        onClick={() => void fitView({ padding: 0.28, duration: 250, maxZoom: 0.7 })}
        aria-label="Enquadrar todos os painéis"
        title="Enquadrar todos os painéis"
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
      >
        <ScanSearch className="size-3.5" />
      </button>
      <button
        onClick={onDeleteSelected}
        disabled={selectedCount === 0}
        aria-label="Excluir painéis selecionados"
        title={selectedCount ? 'Excluir seleção' : 'Selecione um painel para excluir'}
        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground disabled:opacity-35"
      >
        <Trash2 className="size-3.5" />
      </button>
      {menuOpen && (
        <div className="absolute left-0 top-full z-30 mt-1 min-w-40 rounded-lg border border-border bg-card p-1 shadow-xl">
          {panelTypes.map(({ kind, title }) => (
            <button
              key={kind}
              onClick={() => {
                onAdd(kind);
                setMenuOpen(false);
              }}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-hover hover:text-foreground"
            >
              {title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CanvasInitialFit({ nodeCount }: { nodeCount: number }) {
  const { fitView } = useReactFlow();
  const hasFitted = useRef(false);
  useEffect(() => {
    if (nodeCount === 0 || hasFitted.current) return;
    hasFitted.current = true;
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.28, maxZoom: 0.7, duration: 200 });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [fitView, nodeCount]);
  return null;
}
