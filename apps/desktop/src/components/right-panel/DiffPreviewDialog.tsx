import { Modal } from '../shared/Modal';

/** Diff unificado somente leitura (usado quando o arquivo não pode abrir no editor, ex.: excluído). */
export function DiffPreviewDialog({ title, diff, open, onClose }: { title: string; diff: string; open: boolean; onClose: () => void }) {
  const lines = diff.split('\n');
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()} title={title} width={760}>
      <pre className="cx-diff" tabIndex={0} aria-label="Diff do arquivo">
        {diff.trim() ? lines.map((line, index) => (
          <span key={index} className={line.startsWith('+') && !line.startsWith('+++') ? 'is-add' : line.startsWith('-') && !line.startsWith('---') ? 'is-del' : line.startsWith('@@') ? 'is-hunk' : undefined}>{line}{'\n'}</span>
        )) : 'Sem diferenças para exibir.'}
      </pre>
    </Modal>
  );
}
