import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { GitHubPullRequest, Project } from '@cactos-ide/shared-types';
import { githubCreatePullRequest, runtimeErrorMessage } from '../../lib/runtime';
import { Modal } from '../shared/Modal';

type Props = {
  open: boolean;
  project: Project;
  head: string;
  baseOptions: string[];
  defaultTitle: string;
  /** Impedimentos reais (sem upstream, commits não enviados…). Vazio = pode criar. */
  blockers: string[];
  repositoryLabel: string;
  onClose: () => void;
  onCreated: (pullRequest: GitHubPullRequest) => void;
};

/** Revisão explícita de título, descrição, base/head e repositório antes de publicar o PR. */
export function PullRequestDialog({ open, project, head, baseOptions, defaultTitle, blockers, repositoryLabel, onClose, onCreated }: Props) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [base, setBase] = useState('main');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(defaultTitle);
    setBody('');
    setConfirmed(false);
    setError(null);
    setBase(baseOptions.includes('main') ? 'main' : (baseOptions.find((name) => name !== head) ?? 'main'));
  }, [open, defaultTitle, baseOptions, head]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onCreated(await githubCreatePullRequest(project.path, title.trim(), body, base, head));
      onClose();
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível criar o pull request.'));
    } finally {
      setBusy(false);
    }
  };

  const invalid = !title.trim() || base === head || blockers.length > 0;
  return (
    <Modal open={open} onOpenChange={(next) => !busy && !next && onClose()} title="Criar pull request" width={600}>
      <div className="cx-form">
        <div className="cx-readonly"><strong>Repositório</strong><span className="cx-mono">{repositoryLabel}</span></div>
        <div className="cx-field-row">
          <label className="cx-field cx-grow"><span className="cx-label">Base (destino)</span>
            <select className="cx-select" value={base} onChange={(event) => setBase(event.target.value)}>{baseOptions.map((name) => <option key={name} value={name}>{name}</option>)}</select>
          </label>
          <label className="cx-field cx-grow"><span className="cx-label">Head (origem)</span><input className="cx-input cx-mono" value={head} readOnly /></label>
        </div>
        <label className="cx-field"><span className="cx-label">Título</span><input className="cx-input" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus /></label>
        <label className="cx-field"><span className="cx-label">Descrição</span><textarea className="cx-input cx-textarea" rows={6} value={body} onChange={(event) => setBody(event.target.value)} placeholder="O que muda e por quê" /></label>
        {blockers.map((text) => <p key={text} role="alert" className="cx-form-error">{text}</p>)}
        {base === head && <p role="alert" className="cx-form-error">A base e o head não podem ser a mesma branch.</p>}
        {error && <p role="alert" className="cx-form-error">{error}</p>}
        <label className="cx-check"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> Revisei os dados e quero publicar este pull request no GitHub.</label>
        <div className="cx-modal-footer">
          <button type="button" className="cx-button" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="button" className="cx-button cx-button--primary" disabled={invalid || !confirmed || busy} onClick={() => void submit()}>
            {busy && <Loader2 size={14} className="cx-spin" aria-hidden />} Criar pull request
          </button>
        </div>
      </div>
    </Modal>
  );
}
