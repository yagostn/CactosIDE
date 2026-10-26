import { useCallback, useEffect, useState } from 'react';
import { Loader2, Minus, Plus } from 'lucide-react';
import type { Project } from '@cactos-ide/shared-types';
import { runtimeErrorMessage } from '../../lib/runtime';
import { buildHunkPatch, parseFileDiff, type ParsedFileDiff } from '../../lib/diff-hunks';
import { gitApplyHunk, gitFileDiff } from '../../lib/workspace-tools';
import { Modal } from '../shared/Modal';
import type { ChangeItem } from './git-model';

type Props = { open: boolean; project: Project; item: ChangeItem | null; onClose: () => void; onChanged: () => void };

/** Stage/unstage por trecho: cada hunk vira um patch aplicado somente ao índice (o arquivo em disco não muda). */
export function HunkStageDialog({ open, project, item, onClose, onChanged }: Props) {
  const staged = item?.kind === 'staged';
  const [parsed, setParsed] = useState<ParsedFileDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!item) return;
    setLoading(true);
    try {
      setParsed(parseFileDiff(await gitFileDiff(project.path, item.path, staged)));
      setError(null);
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível ler o diff do arquivo.'));
    } finally {
      setLoading(false);
    }
  }, [item, project.path, staged]);

  useEffect(() => {
    setParsed(null);
    setNotice(null);
    if (open) void load();
  }, [open, load]);

  const apply = async (index: number) => {
    if (!parsed) return;
    setBusy(index);
    setError(null);
    setNotice(null);
    try {
      await gitApplyHunk(project.path, buildHunkPatch(parsed, index), staged);
      setNotice(staged ? `Trecho ${index + 1} removido do stage` : `Trecho ${index + 1} adicionado ao stage`);
      onChanged();
      await load();
    } catch (caught) {
      setError(runtimeErrorMessage(caught, 'Não foi possível aplicar o trecho.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal open={open} onOpenChange={(next) => !next && busy === null && onClose()} title={`Trechos de ${item?.path ?? ''}`} description={staged ? 'Trechos em stage: remova do stage um por um.' : 'Adicione ao stage apenas os trechos desejados; o restante continua não staged.'} width={760}>
      {loading && !parsed && <p className="cx-hint"><Loader2 size={12} className="cx-spin" aria-hidden /> Lendo trechos…</p>}
      {parsed?.binary && <p className="cx-form-error" role="alert">Arquivos binários não suportam stage por trecho.</p>}
      {parsed && !parsed.binary && parsed.hunks.length === 0 && !loading && <p className="cx-hint" role="status">Nenhum trecho {staged ? 'em stage' : 'não staged'} neste arquivo.</p>}
      <div className="cx-hunks">
        {parsed?.hunks.map((hunk) => (
          <section key={`${hunk.index}:${hunk.header}`} className="cx-hunk" aria-label={`Trecho ${hunk.index + 1}`}>
            <header>
              <code className="cx-truncate">{hunk.header}</code>
              <span className="cx-git-stat"><span className="is-add">+{hunk.additions}</span><span className="is-del">−{hunk.deletions}</span></span>
              <button type="button" className="cx-button cx-button--sm" disabled={busy !== null} onClick={() => void apply(hunk.index)}>
                {busy === hunk.index ? <Loader2 size={12} className="cx-spin" aria-hidden /> : staged ? <Minus size={12} aria-hidden /> : <Plus size={12} aria-hidden />}
                {staged ? 'Remover do stage' : 'Adicionar ao stage'}
              </button>
            </header>
            <pre className="cx-diff cx-diff--small">{hunk.lines.map((line, index) => <span key={index} className={line.startsWith('+') ? 'is-add' : line.startsWith('-') ? 'is-del' : undefined}>{line}{'\n'}</span>)}</pre>
          </section>
        ))}
      </div>
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {notice && !error && <p role="status" className="cx-git-notice">{notice}</p>}
      <div className="cx-modal-footer"><button type="button" className="cx-button" onClick={onClose} disabled={busy !== null}>Fechar</button></div>
    </Modal>
  );
}
