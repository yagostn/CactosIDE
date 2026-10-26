import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';

type FormFieldProps = {
  label: string;
  description?: string;
  error?: string | null;
  children: ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>;
  trailing?: ReactNode;
};

/** Rótulo + controle + descrição + erro inline, ligados por id/aria-describedby (acessível por teclado e leitor de tela). */
export function FormField({ label, description, error, children, trailing }: FormFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [description && hintId, error && errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className="ds-field">
      <div className="ds-field-head">
        <label htmlFor={id} className="ds-label">{label}</label>
        {trailing}
      </div>
      {isValidElement(children) && cloneElement(children, { id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {description && <p id={hintId} className="ds-description">{description}</p>}
      {error && <p id={errorId} role="alert" className="ds-error">{error}</p>}
    </div>
  );
}
