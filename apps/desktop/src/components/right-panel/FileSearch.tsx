import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { runtimeErrorMessage } from '../../lib/runtime';
import { cancelSearch, searchContent, searchFileNames, type ContentMatch, type ContentSearchOutcome, type NameSearchOutcome, type SearchOptions } from '../../lib/workspace-tools';
import { EmptyState } from '../shared/EmptyState';
import { fileIcon } from './file-icons';

export type SearchMode = 'names' | 'content';

type FileSearchProps = {
  project: Project;
  mode: SearchMode;
  query: string;
  options: SearchOptions;
  onOpen: (path: string, line?: number) => void;
};

const DEBOUNCE_MS = 250;

function pathPatternMatches(path: string, rawPatterns: string | undefined): boolean {
  const patterns = (rawPatterns ?? '').split(/[\n,]/).map((pattern) => pattern.trim()).filter(Boolean);
  if (!patterns.length) return false;
  return patterns.some((pattern) => {
    const hasSlash = pattern.includes('/');
    let source = '';
    for (let index = 0; index < pattern.length; index += 1) {
      const char = pattern[index];
      if (char === '*' && pattern[index + 1] === '*') {
        index += 1;
        if (pattern[index + 1] === '/') { index += 1; source += '(?:.*/)?'; }
        else source += '.*';
      } else if (char === '*') source += '[^/]*';
      else if (char === '?') source += '[^/]';
      else source += char.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
    }
    const expression = hasSlash ? `^${source}$` : `(?:^|/)${source}$`;
    try { return new RegExp(expression).test(path); } catch { return false; }
  });
}

/** Realça a primeira ocorrência (sem diferenciar caixa) de `query` em `text`. */
function highlight(text: string, query: string) {
  const index = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + query.length)}</mark>
      {text.slice(index + query.length)}
    </>
  );
}

function PreviewLine({ match }: { match: ContentMatch }) {
  const { preview, column, length } = match;
  if (length === 0) return <>{preview}</>;
  return (
    <>
      {preview.slice(0, column)}
      <mark>{preview.slice(column, column + length)}</mark>
      {preview.slice(column + length)}
    </>
  );
}

/** Pesquisa real por nome ou conteúdo, com debounce, cancelamento e resultados clicáveis. */
export function FileSearch({ project, mode, query, options, onOpen }: FileSearchProps) {
  const [names, setNames] = useState<NameSearchOutcome | null>(null);
  const [content, setContent] = useState<ContentSearchOutcome | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const optionsKey = JSON.stringify(options);

  useEffect(() => {
    const trimmed = query.trim();
    setError(null);
    if (!trimmed) {
      setNames(null);
      setContent(null);
      setLoading(false);
      return;
    }
    const searchId = crypto.randomUUID();
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      const run = mode === 'names' ? searchFileNames(project.path, trimmed, options, searchId).then((outcome) => !cancelled && (setNames(outcome), setContent(null))) : searchContent(project.path, query, options, searchId).then((outcome) => !cancelled && (setContent(outcome), setNames(null)));
      run
        .catch((caught) => {
          if (!cancelled) setError(runtimeErrorMessage(caught, 'A pesquisa falhou.'));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      void cancelSearch(searchId).catch(() => undefined);
    };
    // optionsKey representa options sem disparar a cada render.
     
  }, [project.path, mode, query, optionsKey]);

  const visibleNameMatches = useMemo(() => (names?.matches ?? []).filter((match) =>
    (!options.includeFiles || pathPatternMatches(match.path, options.includeFiles)) &&
    (!options.excludeFiles || !pathPatternMatches(match.path, options.excludeFiles))),
  [names, options.includeFiles, options.excludeFiles]);
  const visibleContentMatches = useMemo(() => (content?.matches ?? []).filter((match) =>
    (!options.includeFiles || pathPatternMatches(match.path, options.includeFiles)) &&
    (!options.excludeFiles || !pathPatternMatches(match.path, options.excludeFiles))),
  [content, options.includeFiles, options.excludeFiles]);

  const groups = useMemo(() => {
    const map = new Map<string, ContentMatch[]>();
    for (const match of visibleContentMatches) map.set(match.path, [...(map.get(match.path) ?? []), match]);
    return [...map.entries()];
  }, [visibleContentMatches]);

  if (!query.trim()) return null;
  if (error) return <p role="alert" className="cx-form-error cx-pad">{error}</p>;

  const total = mode === 'names' ? visibleNameMatches.length : visibleContentMatches.length;
  const skipped = content ? content.skippedBinary + content.skippedLarge + content.skippedEncoding : 0;

  return (
    <div className="cx-search-results-pane" aria-busy={loading}>
      <div className="cx-search-status" role="status" aria-live="polite">
        {loading && <Loader2 size={12} className="cx-spin" aria-hidden />}
        {loading ? 'Pesquisando…' : `${total} resultado${total === 1 ? '' : 's'}${mode === 'content' && groups.length ? ` em ${groups.length} arquivo${groups.length === 1 ? '' : 's'}` : ''}`}
        {(names?.truncated || content?.truncated) && !loading && <span> · limite atingido; refine a busca</span>}
      </div>
      {mode === 'content' && content && !loading && (
        <p className="cx-hint cx-pad">
          {content.filesScanned} arquivo{content.filesScanned === 1 ? '' : 's'} lido{content.filesScanned === 1 ? '' : 's'}
          {skipped > 0 && ` · ${content.skippedBinary} binário(s), ${content.skippedLarge} acima de 2 MiB e ${content.skippedEncoding} fora de UTF-8 ignorados`}
          {content.remote && ' · busca executada no host remoto via grep'}
          . Segredos (.env, chaves) e pastas como .git e node_modules são ignorados.
        </p>
      )}
      {!loading && total === 0 && <EmptyState title="Nada encontrado" description={mode === 'names' ? 'Tente parte do nome ou do caminho.' : 'Ajuste o texto ou as opções (Aa, palavra inteira, regex).'} />}
      {mode === 'names' &&
        visibleNameMatches.map((match) => {
          const { Icon, tone } = fileIcon(match.name);
          const directory = match.path.slice(0, Math.max(0, match.path.length - match.name.length - 1));
          return (
            <button key={match.path} type="button" className="cx-result-row" title={match.path} onClick={() => onOpen(match.path)}>
              <Icon size={14} className={`cx-ficon cx-ficon--${tone}`} aria-hidden />
              <span className="cx-result-name">{highlight(match.name, query.trim())}</span>
              <span className="cx-result-dir cx-truncate">{directory}</span>
            </button>
          );
        })}
      {mode === 'content' &&
        groups.map(([path, matches]) => {
          const isCollapsed = collapsed.has(path);
          const name = path.split('/').pop() ?? path;
          const { Icon, tone } = fileIcon(name);
          return (
            <div key={path} className="cx-result-group">
              <button type="button" className="cx-result-file" aria-expanded={!isCollapsed} onClick={() => setCollapsed((previous) => { const next = new Set(previous); if (next.has(path)) next.delete(path); else next.add(path); return next; })}>
                {isCollapsed ? <ChevronRight size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
                <Icon size={14} className={`cx-ficon cx-ficon--${tone}`} aria-hidden />
                <span className="cx-truncate" title={path}>{name}</span>
                <span className="cx-result-dir cx-truncate">{path.slice(0, Math.max(0, path.length - name.length - 1))}</span>
                <span className="cx-count">{matches.length}</span>
              </button>
              {!isCollapsed &&
                matches.map((match) => (
                  <button key={`${match.line}:${match.column}`} type="button" className="cx-result-line" onClick={() => onOpen(match.path, match.line)} title={`${match.path}:${match.line}`}>
                    <span className="cx-result-lineno">{match.line}</span>
                    <span className="cx-result-text"><PreviewLine match={match} /></span>
                  </button>
                ))}
            </div>
          );
        })}
    </div>
  );
}
