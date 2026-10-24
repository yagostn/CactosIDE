import { useState } from 'react';
import { Plus, SquareTerminal } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { TerminalPane } from './TerminalPane';

export function ConsoleWorkspace({ project }: { project: Project | null }) {
  const [columns, setColumns] = useState<1 | 2 | 3>(2);
  const [terminalCount, setTerminalCount] = useState(1);
  const [activeTerminalIndex, setActiveTerminalIndex] = useState(0);

  return (
    <main className="cactos-console-workspace flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-4">
        <SquareTerminal className="size-4 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-medium">Terminal</div>
          <div className="text-[10px] text-faint">{terminalCount} terminal{terminalCount === 1 ? '' : 's'} · {project?.name ?? 'Nenhum projeto selecionado'}</div>
        </div>
        <div className="cactos-terminal-tabs flex min-w-0 max-w-[38%] items-center gap-0.5 overflow-x-auto rounded-md border border-border bg-surface p-0.5">
          {Array.from({ length: terminalCount }, (_, index) => (
            <button
              key={`terminal-tab-${index}`}
              type="button"
              onClick={() => setActiveTerminalIndex(index)}
              aria-selected={activeTerminalIndex === index}
              className={`h-6 shrink-0 rounded px-2 text-[10px] ${activeTerminalIndex === index ? 'bg-hover text-foreground' : 'text-faint hover:text-foreground'}`}
            >
              Terminal {index + 1}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 rounded-md border border-border bg-surface p-0.5">
          {([1, 2, 3] as const).map((count) => (
            <button
              key={count}
              onClick={() => setColumns(count)}
              aria-pressed={columns === count}
              className={`h-6 rounded px-2 text-[10px] ${columns === count ? 'bg-hover text-foreground' : 'text-faint hover:text-foreground'}`}
            >
              {count} col
            </button>
          ))}
        </div>
        <button
          onClick={() => setTerminalCount((count) => { const next = Math.min(6, count + 1); setActiveTerminalIndex(next - 1); return next; })}
          disabled={terminalCount >= 6 || !project}
          className="flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[10px] text-muted-foreground hover:bg-hover hover:text-foreground disabled:opacity-40"
        >
          <Plus className="size-3" /> Terminal
        </button>
      </header>
      <div className="cactos-console-body min-h-0 min-w-0 flex-1 overflow-auto p-3">
        {project ? (
          <div className="cactos-console-grid grid h-full min-h-0 min-w-0 gap-3" style={{ gridTemplateColumns: `repeat(${Math.min(columns, terminalCount)}, minmax(0, 1fr))`, gridAutoRows: terminalCount > columns ? 'minmax(240px, 1fr)' : 'minmax(0, 1fr)' }}>
            {Array.from({ length: terminalCount }, (_, index) => (
              <section key={`terminal-${index}`} className={`cactos-console-terminal flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-surface ${activeTerminalIndex === index ? 'border-primary/45' : 'border-border'}`} style={terminalCount === 1 ? { gridColumn: '1 / -1' } : undefined}>
                <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-2.5 text-[10px] text-muted-foreground">
                  <span className="size-1.5 rounded-full bg-ok" />
                  Terminal {index + 1}
                  <span className="ml-auto truncate font-mono text-faint">{project.path}</span>
                </div>
                <TerminalPane project={project} />
              </section>
            ))}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-faint">Selecione ou crie um projeto para abrir o terminal.</div>
        )}
      </div>
    </main>
  );
}
