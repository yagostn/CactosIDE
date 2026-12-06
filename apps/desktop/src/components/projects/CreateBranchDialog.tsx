import { useEffect, useState, type FormEvent } from 'react';
import { GitBranch, Loader2 } from 'lucide-react';
import type { GitBranch as GitBranchInfo } from '@cactos-ide/shared-types';
import { gitBranches, gitCreateBranch, runtimeErrorMessage } from '../../lib/runtime';
import { validateBranchName } from '../../lib/worktree-naming';
import { Button } from '../ui/Button';
import { Modal } from '../shared/Modal';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectPath: string;
  onCreated: () => void;
};

export function CreateBranchDialog({ open, onOpenChange, projectPath, onCreated }: Props) {
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [name, setName] = useState('');
  const [base, setBase] = useState('');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setName('');
    setError(null);
    setLoading(true);
    void gitBranches(projectPath).then((items) => {
      if (cancelled) return;
      setBranches(items);
      setBase(items.find((branch) => branch.current)?.name ?? items[0]?.name ?? '');
    }).catch((caught) => {
      if (!cancelled) setError(runtimeErrorMessage(caught, 'Não foi possível carregar as branches.'));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [open, projectPath]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const branch = name.trim();
    const problem = validateBranchName(branch);
    if (problem) return setError(problem);
    if (branches.some((item) => item.name === branch)) return setError('Já existe uma branch com esse nome.');
    setCreating(true);
    setError(null);
    try {
      await gitCreateBranch(projectPath, branch, base || undefined);
      onCreated();
      onOpenChange(false);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível criar a branch.'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={(next) => !creating && onOpenChange(next)} title="Criar branch" description="Cria uma branch Git no projeto atual e muda para ela. Nenhum worktree ou diretório adicional será criado.">
      <form className="cx-form" onSubmit={submit}>
        <label className="cx-field">
          <span className="cx-label">Nome da branch</span>
          <input className="cx-input cx-mono" autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="feature/minha-alteracao" spellCheck={false} />
        </label>
        <label className="cx-field">
          <span className="cx-label">Criar a partir de</span>
          <select className="cx-select cx-mono" value={base} disabled={loading || branches.length === 0} onChange={(event) => setBase(event.target.value)}>
            {branches.map((branch) => <option key={branch.name} value={branch.name}>{branch.name}{branch.current ? ' · atual' : ''}</option>)}
          </select>
        </label>
        {error && <p className="cx-form-error" role="alert">{error}</p>}
        <div className="cx-modal-footer">
          <Button variant="ghost" disabled={creating} onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="primary" type="submit" disabled={loading || creating || !name.trim()} icon={creating ? <Loader2 className="cx-spin" size={14} /> : <GitBranch size={14} />}>
            Criar branch
          </Button>
        </div>
      </form>
    </Modal>
  );
}
