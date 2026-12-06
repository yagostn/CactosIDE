import { useEffect, useState } from 'react';
import { Check, ChevronDown, FolderOpen, GitBranch, Loader2, Search } from 'lucide-react';
import type { GitBranch as GitBranchInfo, GitWorktree } from '@cactos-ide/shared-types';
import { gitBranches, gitCheckout, gitWorktrees, runtimeErrorMessage } from '../../lib/runtime';
import { basename } from '../../lib/agent-meta';
import { Button } from '../ui/Button';
import { Modal } from '../shared/Modal';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectPath: string;
  currentBranch: string | null;
  onChanged: () => void;
  onOpenExistingWorktree: (path: string, branch: string) => void;
};

export function SwitchBranchDialog({ open, onOpenChange, projectPath, currentBranch, onChanged, onOpenExistingWorktree }: Props) {
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [worktrees, setWorktrees] = useState<GitWorktree[]>([]);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [othersOpen, setOthersOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setQuery('');
    setOthersOpen(false);
    void Promise.allSettled([gitBranches(projectPath), gitWorktrees(projectPath)]).then(([branchResult, worktreeResult]) => {
      if (cancelled) return;
      if (branchResult.status === 'fulfilled') setBranches(branchResult.value);
      else setError(runtimeErrorMessage(branchResult.reason, 'Não foi possível carregar as branches.'));
      setWorktrees(worktreeResult.status === 'fulfilled' ? worktreeResult.value : []);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [open, projectPath]);

  const change = async (branch: string) => {
    if (branch === currentBranch || switching) return;
    const existing = worktrees.find((worktree) => worktree.path !== projectPath && worktree.branch?.replace(/^refs\/heads\//, '') === branch);
    if (existing) {
      onOpenExistingWorktree(existing.path, branch);
      onOpenChange(false);
      return;
    }
    setSwitching(branch);
    setError(null);
    try {
      await gitCheckout(projectPath, branch);
      onChanged();
      onOpenChange(false);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível trocar de branch.'));
    } finally {
      setSwitching(null);
    }
  };

  const current = branches.find((branch) => branch.name === currentBranch);
  const otherBranches = branches
    .filter((branch) => branch.name !== currentBranch)
    .filter((branch) => branch.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  const otherCount = branches.filter((branch) => branch.name !== currentBranch).length;

  return (
    <Modal open={open} onOpenChange={(next) => !switching && onOpenChange(next)} title="Trocar de branch" description={`Projeto · ${basename(projectPath)}`} width={480} className="cx-switch-branch-modal">
      {error && <p className="cx-form-error" role="alert">{error}</p>}
      {loading ? (
        <div className="cx-branch-switch-empty"><Loader2 className="cx-spin" size={16} aria-hidden /> Buscando branches do repositório…</div>
      ) : branches.length === 0 ? (
        <div className="cx-branch-switch-empty"><GitBranch size={16} aria-hidden /> Nenhuma branch encontrada neste projeto.</div>
      ) : (
        <div className="cx-branch-switch-content" aria-busy={Boolean(switching)}>
          <div className="cx-branch-switch-label">Branch atual</div>
          <div className="cx-branch-switch-current">
            <span className="cx-branch-switch-icon"><GitBranch size={15} aria-hidden /></span>
            <span className="cx-truncate">{current?.name ?? currentBranch ?? 'HEAD desanexado'}</span>
            <small><Check size={12} aria-hidden /> Atual</small>
          </div>
          <button type="button" className="cx-branch-switch-other-toggle" aria-expanded={othersOpen} disabled={otherCount === 0 || Boolean(switching)} onClick={() => { setOthersOpen((value) => !value); setQuery(''); }}>
            <GitBranch size={14} aria-hidden />
            <span>Outras branches</span>
            <small>{otherCount}</small>
            <ChevronDown size={14} aria-hidden data-open={othersOpen} />
          </button>
          {othersOpen && (
            <>
              <div className="cx-branch-switch-search">
                <Search size={15} aria-hidden />
                <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar branch…" aria-label="Buscar branch" disabled={Boolean(switching)} />
                <kbd>{otherBranches.length}</kbd>
              </div>
              {otherBranches.length === 0 ? (
                <div className="cx-branch-switch-empty">Nenhuma branch corresponde a “{query}”.</div>
              ) : (
                <div className="cx-branch-switch-list" role="listbox" aria-label="Outras branches">
                  {otherBranches.map((branch) => (
                    <button type="button" role="option" aria-selected={false} key={branch.name} disabled={Boolean(switching)} onClick={() => void change(branch.name)}>
                      <span className="cx-branch-switch-icon">{switching === branch.name ? <Loader2 className="cx-spin" size={15} aria-hidden /> : <GitBranch size={15} aria-hidden />}</span>
                      <span className="cx-truncate">{branch.name}</span>
                      {switching === branch.name ? <small>Alternando…</small> : worktrees.some((worktree) => worktree.path !== projectPath && worktree.branch?.replace(/^refs\/heads\//, '') === branch.name) ? <small><FolderOpen size={11} aria-hidden /> Abrir existente</small> : null}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
      <div className="cx-modal-footer"><Button variant="ghost" disabled={Boolean(switching)} onClick={() => onOpenChange(false)}>Cancelar</Button></div>
    </Modal>
  );
}
