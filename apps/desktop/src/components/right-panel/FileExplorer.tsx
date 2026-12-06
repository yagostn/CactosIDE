import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronsDownUp, Copy, ExternalLink, FilePlus2, FolderPlus, FolderTree, MoreHorizontal, Pencil, RefreshCw, Search, Trash2, FolderInput, CopyPlus, Eye, EyeOff, X, CaseSensitive, WholeWord, Regex, SlidersHorizontal } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { createProjectFile, isTauriRuntime, runtimeErrorMessage } from '../../lib/runtime';
import { copyPath, createDirectory, deletePath, renamePath, revealInFileManager, type SearchOptions } from '../../lib/workspace-tools';
import { baseName, flattenTree, joinPath, parentOf, uniqueCopyName, validateEntryName, type TreeRow } from '../../lib/file-tree';
import { badgeFor, buildStatusIndex } from '../../lib/git-status-map';
import { selectRepo, useRepoStatus } from '../../stores/repo-status-store';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { ContextMenu } from '../shared/ContextMenu';
import { EmptyState } from '../shared/EmptyState';
import { IconButton } from '../shared/IconButton';
import { Menu, MenuItem, MenuSeparator } from '../shared/Menu';
import { Modal } from '../shared/Modal';
import { VirtualList } from '../shared/VirtualList';
import { FileSearch, type SearchMode } from './FileSearch';
import { FileTreeNode } from './FileTreeNode';
import { useFileTree } from './use-file-tree';

const ROW_HEIGHT = 24;

export type PathChange = { type: 'rename'; from: string; to: string } | { type: 'delete'; from: string };

type FileExplorerProps = {
  project: Project | null;
  active: boolean;
  onOpenFile: (path: string, line?: number) => void;
  onPathChange?: (change: PathChange) => void;
  /** Retorna uma mensagem quando o caminho não pode ser alterado (ex.: arquivo aberto e não salvo). */
  guardPath?: (path: string) => string | null;
};

type Draft = { parent: string; kind: 'file' | 'folder' } | null;
type MenuState = { x: number; y: number; path: string | null } | null;

export function FileExplorer({ project, active, onOpenFile, onPathChange, guardPath }: FileExplorerProps) {
  const { dirs, expanded, ignored, toggle, expand, collapseAll, refresh } = useFileTree(project);
  const repo = useRepoStatus(selectRepo(project?.id ?? null));
  const refreshRepo = useRepoStatus((state) => state.refresh);
  const [mode, setMode] = useState<SearchMode>('names');
  const [query, setQuery] = useState('');
  const [searchOptions, setSearchOptions] = useState<Pick<SearchOptions, 'regex' | 'caseSensitive' | 'wholeWord'>>({});
  const [showHidden, setShowHidden] = useState(true);
  const [hideIgnored, setHideIgnored] = useState(false);
  const [includeIgnoredInSearch, setIncludeIgnoredInSearch] = useState(false);
  const [showSearchDetails, setShowSearchDetails] = useState(false);
  const [includeFiles, setIncludeFiles] = useState('');
  const [excludeFiles, setExcludeFiles] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [moveTarget, setMoveTarget] = useState('');
  const [error, setError] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const remote = Boolean(project?.path.startsWith('ssh://'));

  const statusIndex = useMemo(() => buildStatusIndex(repo.status?.changes ?? []), [repo.status]);
  const rows = useMemo<TreeRow[]>(
    () => flattenTree(dirs, expanded, { showHidden, hidden: hideIgnored ? ignored : undefined, draft }),
    [dirs, expanded, showHidden, hideIgnored, ignored, draft],
  );
  const selectableRows = rows.filter((row): row is Extract<TreeRow, { kind: 'entry' }> => row.kind === 'entry');
  const selectedIndex = rows.findIndex((row) => row.kind === 'entry' && row.path === selected);

  // Status Git: ao ativar a aba e quando o watcher avisa de mudanças.
  useEffect(() => {
    if (project && active) void refreshRepo(project);
  }, [project, active, refreshRepo]);
  useEffect(() => {
    if (!project || !active) return;
    const onGitChanged = () => void refreshRepo(project);
    window.addEventListener('cactos-ide:git-changed', onGitChanged);
    return () => window.removeEventListener('cactos-ide:git-changed', onGitChanged);
  }, [project, active, refreshRepo]);

  const siblingsOf = useCallback(
    (directory: string) => new Set((dirs.get(directory)?.entries ?? []).map((entry) => entry.name)),
    [dirs],
  );
  const validate = useCallback((name: string, parent: string, current?: string) => validateEntryName(name, siblingsOf(parent), current), [siblingsOf]);
  const run = async (action: () => Promise<void>, fallback: string) => {
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(runtimeErrorMessage(caught, fallback));
    }
  };
  const afterChange = (directory: string) => {
    refresh(directory);
    if (project) void refreshRepo(project);
  };

  const startCreate = (kind: 'file' | 'folder', parent?: string) => {
    const target = parent ?? (selected ? (rows.find((row) => row.kind === 'entry' && row.path === selected && row.directory) ? selected : parentOf(selected)) : '');
    if (target) expand(target);
    setRenaming(null);
    setDraft({ parent: target, kind });
  };

  const commitDraft = (parent: string, kind: 'file' | 'folder', name: string) =>
    void run(async () => {
      if (!project) return;
      const path = joinPath(parent, name);
      if (kind === 'file') await createProjectFile(project.path, path);
      else await createDirectory(project.path, path);
      setDraft(null);
      afterChange(parent);
      setSelected(path);
      if (kind === 'file') onOpenFile(path);
      else expand(path);
    }, kind === 'file' ? 'Não foi possível criar o arquivo.' : 'Não foi possível criar a pasta.');

  const commitRename = (path: string, name: string) =>
    void run(async () => {
      if (!project) return;
      const blocked = guardPath?.(path);
      if (blocked) {
        setRenaming(null);
        throw new Error(blocked);
      }
      const to = joinPath(parentOf(path), name);
      await renamePath(project.path, path, to);
      setRenaming(null);
      onPathChange?.({ type: 'rename', from: path, to });
      afterChange(parentOf(path));
      setSelected(to);
    }, 'Não foi possível renomear.');

  const duplicate = (path: string) =>
    void run(async () => {
      if (!project) return;
      const parent = parentOf(path);
      const target = joinPath(parent, uniqueCopyName(baseName(path), siblingsOf(parent)));
      await copyPath(project.path, path, target);
      afterChange(parent);
      setSelected(target);
    }, 'Não foi possível duplicar.');

  const confirmDelete = () =>
    void run(async () => {
      if (!project || !toDelete) return;
      const blocked = guardPath?.(toDelete);
      if (blocked) {
        setToDelete(null);
        throw new Error(blocked);
      }
      await deletePath(project.path, toDelete);
      onPathChange?.({ type: 'delete', from: toDelete });
      afterChange(parentOf(toDelete));
      setSelected(null);
      setToDelete(null);
    }, 'Não foi possível excluir.');

  const confirmMove = () =>
    void run(async () => {
      if (!project || !moving) return;
      const blocked = guardPath?.(moving);
      if (blocked) {
        setMoving(null);
        throw new Error(blocked);
      }
      const destination = moveTarget.trim().replace(/^\/+|\/+$/g, '');
      const to = joinPath(destination, baseName(moving));
      await renamePath(project.path, moving, to);
      onPathChange?.({ type: 'rename', from: moving, to });
      afterChange(parentOf(moving));
      afterChange(destination);
      setMoving(null);
      setSelected(to);
    }, 'Não foi possível mover.');

  const copyText = (text: string) => void navigator.clipboard?.writeText(text);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (draft || renaming) return;
    const entry = selectableRows.find((row) => row.path === selected);
    const move = (step: number) => {
      const index = selectableRows.findIndex((row) => row.path === selected);
      const next = selectableRows[Math.min(selectableRows.length - 1, Math.max(0, index + step))];
      if (next) setSelected(next.path);
    };
    if (event.key === 'ArrowDown') move(1);
    else if (event.key === 'ArrowUp') move(-1);
    else if (event.key === 'ArrowRight' && entry?.directory) {
      if (entry.expanded) move(1);
      else expand(entry.path);
    }
    else if (event.key === 'ArrowLeft' && entry) {
      if (entry.directory && entry.expanded) toggle(entry.path);
      else if (entry.path.includes('/')) setSelected(parentOf(entry.path));
    } else if (event.key === 'Enter' && entry) {
      if (entry.directory) toggle(entry.path);
      else onOpenFile(entry.path);
    }
    else if (event.key === 'F2' && entry) setRenaming(entry.path);
    else if ((event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)) && entry) setToDelete(entry.path);
    else if (event.key === 'ContextMenu' && entry) {
      const rect = (event.target as HTMLElement).getBoundingClientRect();
      setMenu({ x: rect.left + 20, y: rect.bottom, path: entry.path });
    } else return;
    event.preventDefault();
  };

  useEffect(() => {
    if (!selected) return;
    const row = [...(treeRef.current?.querySelectorAll<HTMLElement>('[data-path]') ?? [])].find((node) => node.dataset.path === selected);
    row?.focus({ preventScroll: true });
  }, [selected, selectedIndex]);

  if (!project) return <EmptyState icon={<FolderTree size={18} />} title="Nenhum projeto" description="Adicione um projeto para explorar arquivos." />;

  const searching = query.trim().length > 0;
  const menuEntry = menu?.path ? selectableRows.find((row) => row.path === menu.path) : null;
  const searchPayload: SearchOptions = { ...searchOptions, respectGitignore: !includeIgnoredInSearch, includeFiles, excludeFiles };

  return (
    <section className="cx-files" aria-label="Arquivos">
      <header className="cx-files-header">
        <div className="cx-files-title">
          <span className="cx-truncate" title={project.path}>{project.name}</span>
          <span className="cx-spacer" />
          <IconButton label="Novo arquivo" size="sm" onClick={() => startCreate('file')}><FilePlus2 size={14} aria-hidden /></IconButton>
          <IconButton label="Nova pasta" size="sm" onClick={() => startCreate('folder')} disabled={!isTauriRuntime}><FolderPlus size={14} aria-hidden /></IconButton>
          <IconButton label="Recolher todas as pastas" size="sm" onClick={collapseAll}><ChevronsDownUp size={14} aria-hidden /></IconButton>
          <IconButton label="Atualizar" size="sm" onClick={() => { refresh(); void refreshRepo(project); }}><RefreshCw size={14} aria-hidden /></IconButton>
          <Menu
            label="Opções do explorador"
            align="end"
            width={250}
            trigger={({ open, toggle: toggleMenu, ref, menuId }) => (
              <IconButton ref={ref} label="Opções do explorador" size="sm" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={toggleMenu}><MoreHorizontal size={14} aria-hidden /></IconButton>
            )}
          >
            {() => (
              <>
                <MenuItem role="menuitemcheckbox" checked={showHidden} icon={showHidden ? <Eye size={14} /> : <EyeOff size={14} />} onSelect={() => setShowHidden((value) => !value)}>Mostrar arquivos ocultos</MenuItem>
                <MenuItem role="menuitemcheckbox" checked={hideIgnored} disabled={remote} title={remote ? 'Indisponível em projetos SSH' : undefined} onSelect={() => setHideIgnored((value) => !value)}>Ocultar itens do .gitignore</MenuItem>
                <MenuSeparator />
                <MenuItem role="menuitemcheckbox" checked={includeIgnoredInSearch} onSelect={() => setIncludeIgnoredInSearch((value) => !value)}>Pesquisar também itens ignorados</MenuItem>
              </>
            )}
          </Menu>
        </div>
        <div className="cx-segmented cx-segmented--wide" role="radiogroup" aria-label="Modo de pesquisa">
          {([['names', 'Nomes'], ['content', 'Conteúdo']] as const).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={mode === value} data-active={mode === value || undefined} onClick={() => setMode(value)}>{label}</button>
          ))}
        </div>
        <div className="cx-search-input cx-search-input--compact">
          <Search size={13} aria-hidden />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={mode === 'names' ? 'Encontrar arquivos' : 'Pesquisar no conteúdo'} aria-label={mode === 'names' ? 'Encontrar arquivos por nome' : 'Pesquisar texto nos arquivos'} spellCheck={false} onKeyDown={(event) => { if (event.key === 'Escape') setQuery(''); }} />
          {mode === 'content' && (
            <span className="cx-search-toggles" role="group" aria-label="Opções da pesquisa">
              <button type="button" aria-pressed={Boolean(searchOptions.caseSensitive)} title="Diferenciar maiúsculas" aria-label="Diferenciar maiúsculas" onClick={() => setSearchOptions((value) => ({ ...value, caseSensitive: !value.caseSensitive }))}><CaseSensitive size={14} aria-hidden /></button>
              <button type="button" aria-pressed={Boolean(searchOptions.wholeWord)} title="Palavra inteira" aria-label="Palavra inteira" onClick={() => setSearchOptions((value) => ({ ...value, wholeWord: !value.wholeWord }))}><WholeWord size={14} aria-hidden /></button>
              <button type="button" aria-pressed={Boolean(searchOptions.regex)} title="Expressão regular" aria-label="Expressão regular" onClick={() => setSearchOptions((value) => ({ ...value, regex: !value.regex }))}><Regex size={14} aria-hidden /></button>
            </span>
          )}
          <button type="button" className="cx-search-detail-toggle" aria-label="Alternar detalhes de busca" aria-expanded={showSearchDetails} title="Alternar detalhes de busca" onClick={() => setShowSearchDetails((value) => !value)}><SlidersHorizontal size={14} aria-hidden /></button>
          {query && <button type="button" className="cx-clear" aria-label="Limpar pesquisa" onClick={() => setQuery('')}><X size={12} aria-hidden /></button>}
        </div>
        {showSearchDetails && <div className="cx-search-details">
          <label><span>Arquivos a incluir</span><input value={includeFiles} onChange={(event) => setIncludeFiles(event.target.value)} placeholder="arquivos a incluir (ex.: *.ts, src/**)" aria-label="Arquivos a incluir" spellCheck={false} /></label>
          <label><span>Arquivos a excluir</span><input value={excludeFiles} onChange={(event) => setExcludeFiles(event.target.value)} placeholder="arquivos a excluir (ex.: *.min.js, dist/**)" aria-label="Arquivos a excluir" spellCheck={false} /></label>
        </div>}
        {error && <p role="alert" className="cx-form-error cx-pad">{error}</p>}
      </header>

      {searching ? (
        <div className="cx-files-body"><FileSearch project={project} mode={mode} query={query} options={searchPayload} onOpen={(path, line) => onOpenFile(path, line)} /></div>
      ) : (
        <div
          ref={treeRef}
          className="cx-files-body"
          onKeyDown={onKeyDown}
          onContextMenu={(event) => {
            if ((event.target as HTMLElement).closest('[role="treeitem"]')) return;
            event.preventDefault();
            setMenu({ x: event.clientX, y: event.clientY, path: null });
          }}
        >
          {rows.length === 0 && !dirs.get('')?.loading ? (
            <EmptyState title="Projeto vazio" description="Crie um arquivo ou pasta para começar." />
          ) : (
            <VirtualList
              items={rows}
              rowHeight={ROW_HEIGHT}
              label="Árvore de arquivos"
              className="cx-tree"
              scrollToIndex={selectedIndex}
              getKey={(row) => (row.kind === 'entry' ? row.path : row.key)}
              renderRow={(row) => (
                <FileTreeNode
                  row={row}
                  selected={row.kind === 'entry' && row.path === selected}
                  badge={row.kind === 'entry' ? badgeFor(statusIndex, row.path, row.directory) : null}
                  ignored={row.kind === 'entry' && ignored.has(row.path)}
                  renaming={row.kind === 'entry' && renaming === row.path}
                  onSelect={setSelected}
                  onToggle={toggle}
                  onOpen={(path) => onOpenFile(path)}
                  onContextMenu={(event, path) => setMenu({ x: event.clientX, y: event.clientY, path })}
                  onCommitRename={commitRename}
                  onCancelRename={() => setRenaming(null)}
                  onCommitDraft={commitDraft}
                  onCancelDraft={() => setDraft(null)}
                  validate={validate}
                />
              )}
            />
          )}
        </div>
      )}
      <div className="cx-files-footer" aria-live="polite">
        {repo.status ? <span>{repo.status.changes.length} alteraç{repo.status.changes.length === 1 ? 'ão' : 'ões'}</span> : <span>{repo.error ? 'Git indisponível neste projeto' : '—'}</span>}
      </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} label="Ações do arquivo" onClose={() => setMenu(null)}>
          {(close) => {
            const act = (fn: () => void) => () => { close(); fn(); };
            const directory = menuEntry?.directory ?? true;
            const base = menu.path === null ? '' : directory ? menu.path : parentOf(menu.path);
            return (
              <>
                {menuEntry && !menuEntry.directory && <MenuItem icon={<ExternalLink size={14} />} onSelect={act(() => onOpenFile(menuEntry.path))}>Abrir</MenuItem>}
                <MenuItem icon={<FilePlus2 size={14} />} onSelect={act(() => startCreate('file', base))}>Novo arquivo{menuEntry ? ' aqui' : ''}</MenuItem>
                <MenuItem icon={<FolderPlus size={14} />} onSelect={act(() => startCreate('folder', base))}>Nova pasta{menuEntry ? ' aqui' : ''}</MenuItem>
                {menuEntry && (
                  <>
                    <MenuSeparator />
                    <MenuItem icon={<Pencil size={14} />} trailing="F2" onSelect={act(() => setRenaming(menuEntry.path))}>Renomear</MenuItem>
                    <MenuItem icon={<CopyPlus size={14} />} onSelect={act(() => duplicate(menuEntry.path))}>Duplicar</MenuItem>
                    <MenuItem icon={<FolderInput size={14} />} onSelect={act(() => { setMoveTarget(parentOf(menuEntry.path)); setMoving(menuEntry.path); })}>Mover para…</MenuItem>
                    <MenuSeparator />
                    <MenuItem icon={<Copy size={14} />} onSelect={act(() => copyText(menuEntry.path))}>Copiar caminho relativo</MenuItem>
                    <MenuItem icon={<Copy size={14} />} disabled={remote} onSelect={act(() => copyText(`${project.path.replace(/\/$/, '')}/${menuEntry.path}`))}>Copiar caminho absoluto</MenuItem>
                    <MenuItem icon={<ExternalLink size={14} />} disabled={remote || !isTauriRuntime} title={remote ? 'Disponível apenas em projetos locais' : undefined} onSelect={act(() => void run(() => revealInFileManager(project.path, menuEntry.path), 'Não foi possível revelar o item.'))}>Revelar no gerenciador de arquivos</MenuItem>
                    <MenuSeparator />
                    <MenuItem icon={<Trash2 size={14} />} trailing="⌫" onSelect={act(() => setToDelete(menuEntry.path))}>Excluir…</MenuItem>
                  </>
                )}
                <MenuSeparator />
                <MenuItem icon={<RefreshCw size={14} />} onSelect={act(() => refresh(menuEntry?.directory ? menuEntry.path : base))}>Atualizar</MenuItem>
              </>
            );
          }}
        </ContextMenu>
      )}

      <ConfirmDialog
        open={toDelete !== null}
        destructive
        title="Excluir permanentemente?"
        description={`“${toDelete ?? ''}” será removido do disco${project.path.startsWith('ssh://') ? ' do host remoto' : ''}${toDelete && dirs.has(toDelete) ? ', junto com todo o conteúdo da pasta' : ''}. A Cactos não usa a lixeira: esta ação não pode ser desfeita.`}
        confirmLabel="Excluir"
        onCancel={() => setToDelete(null)}
        onConfirm={confirmDelete}
      />
      <Modal open={moving !== null} onOpenChange={(open) => !open && setMoving(null)} title="Mover para…" description={`Informe a pasta de destino (relativa à raiz do projeto) para “${moving ?? ''}”. Use vazio para a raiz.`} width={460}>
        <form className="cx-form" onSubmit={(event) => { event.preventDefault(); confirmMove(); }}>
          <input className="cx-input cx-mono" autoFocus value={moveTarget} onChange={(event) => setMoveTarget(event.target.value)} aria-label="Pasta de destino" placeholder="src/components" spellCheck={false} />
          <div className="cx-modal-footer">
            <button type="button" className="cx-button" onClick={() => setMoving(null)}>Cancelar</button>
            <button type="submit" className="cx-button cx-button--primary">Mover</button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
