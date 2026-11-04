import { useState } from 'react';
import { Modal } from './Modal';

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  dontAskAgainLabel?: string;
  onConfirm: (dontAskAgain: boolean) => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  destructive = false,
  dontAskAgainLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [dontAskAgain, setDontAskAgain] = useState(false);
  const cancel = () => { setDontAskAgain(false); onCancel(); };
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) cancel();
      }}
      title={title}
      description={description}
      width={440}
    >
      {dontAskAgainLabel && (
        <label className="cx-confirm-skip"><input type="checkbox" checked={dontAskAgain} onChange={(event) => setDontAskAgain(event.target.checked)} />{dontAskAgainLabel}</label>
      )}
      <div className="cx-modal-footer">
        <button type="button" className="cx-button" onClick={cancel} autoFocus>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={`cx-button ${destructive ? 'cx-button--danger' : 'cx-button--primary'}`}
          onClick={() => { const skip = dontAskAgain; setDontAskAgain(false); onConfirm(skip); }}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
