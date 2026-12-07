import { useEffect, useState } from 'react';
import { FileText, Folder, SquareSlash } from 'lucide-react';
import { listDirectory } from '../../lib/runtime';
import type { SlashCommand, Trigger } from '../../lib/composer-suggestions';

export type Suggestion = { key: string; title: string; hint: string; icon: 'file' | 'folder' | 'command'; text: string; run?: () => void };

const LIMIT = 8;

/** Opções para o atalho aberto: comandos ou o conteúdo da pasta digitada depois do "@". */
export function useSuggestions(trigger: Trigger | null, projectPath: string | null, commands: SlashCommand[]): Suggestion[] {
  const query = trigger?.kind === '@' ? trigger.query : null;
  const directory = query === null ? null : query.slice(0, Math.max(0, query.lastIndexOf('/')));
  const [listing, setListing] = useState<{ directory: string; entries: Array<{ name: string; path: string; folder: boolean }> } | null>(null);
  useEffect(() => {
    if (directory === null || !projectPath) return;
    let cancelled = false;
    void Promise.resolve()
      .then(() => listDirectory(projectPath, directory))
      .then((entries) => { if (!cancelled) setListing({ directory, entries: (entries ?? []).map((entry) => ({ name: entry.name, path: entry.relativePath, folder: entry.kind === 'directory' })) }); })
      .catch(() => { if (!cancelled) setListing({ directory, entries: [] }); });
    return () => { cancelled = true; };
  }, [directory, projectPath]);

  if (!trigger) return [];
  if (trigger.kind === '/') {
    const needle = trigger.query.toLowerCase();
    return commands.filter((command) => command.name.toLowerCase().startsWith(needle)).slice(0, LIMIT + 4)
      .map((command) => ({ key: command.name, title: `/${command.name}`, hint: command.description, icon: 'command', text: command.run ? '' : (command.insert ?? `/${command.name} `), run: command.run }));
  }
  if (!listing || listing.directory !== directory) return [];
  const needle = trigger.query.slice(trigger.query.lastIndexOf('/') + 1).toLowerCase();
  return listing.entries
    .filter((entry) => entry.name.toLowerCase().includes(needle))
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
    .slice(0, LIMIT)
    .map((entry) => ({ key: entry.path, title: entry.folder ? `${entry.name}/` : entry.name, hint: entry.path, icon: entry.folder ? 'folder' : 'file', text: entry.folder ? `@${entry.path}/` : `@${entry.path} ` }));
}

export function SuggestionList({ items, active, onPick }: { items: Suggestion[]; active: number; onPick: (item: Suggestion) => void }) {
  return (
    <ul className="chat-suggest" role="listbox" aria-label="Sugestões">
      {items.map((item, index) => (
        <li key={item.key} role="option" aria-selected={index === active}>
          {/* onMouseDown mantém o foco no texto. */}
          <button type="button" tabIndex={-1} onMouseDown={(event) => { event.preventDefault(); onPick(item); }}>
            {item.icon === 'folder' ? <Folder size={14} aria-hidden /> : item.icon === 'file' ? <FileText size={14} aria-hidden /> : <SquareSlash size={14} aria-hidden />}
            <strong>{item.title}</strong>
            <span>{item.hint}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
