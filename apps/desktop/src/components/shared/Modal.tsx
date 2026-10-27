import type { ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

type ModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  width?: number;
  className?: string;
  children: ReactNode;
};

/** Modal acessível (foco preso, Esc fecha, foco volta ao gatilho) sobre Radix Dialog. */
export function Modal({ open, onOpenChange, title, description, width = 520, className, children }: ModalProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="cx-modal-overlay" />
        <Dialog.Content
          className={`cx-modal${className ? ` ${className}` : ''}`}
          style={{ width: `min(${width}px, calc(100vw - 32px))` }}
        >
          <header className="cx-modal-header">
            <Dialog.Title className="cx-modal-title">{title}</Dialog.Title>
            <Dialog.Close className="cx-icon-button cx-icon-button--md" aria-label="Fechar">
              <X size={16} aria-hidden />
            </Dialog.Close>
          </header>
          {description ? (
            <Dialog.Description className="cx-modal-description">{description}</Dialog.Description>
          ) : (
            <Dialog.Description className="sr-only">{title}</Dialog.Description>
          )}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
