import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from './Modal';
import { Button } from '../ui/Button';
import { FormField } from '../ui/FormField';
import { Input } from '../ui/Inputs';

/**
 * Substitutos assíncronos de window.confirm/prompt, no estilo do app (foco preso, Esc cancela, teclado).
 * Sem `DialogHost` montado (testes isolados), caem nos diálogos nativos para não quebrar o fluxo.
 */
type ConfirmRequest = { kind: 'confirm'; title: string; description: string; confirmLabel: string; destructive: boolean; resolve: (value: boolean) => void };
type PromptRequest = { kind: 'prompt'; title: string; label: string; description?: string; defaultValue: string; placeholder?: string; confirmLabel: string; resolve: (value: string | null) => void };
type ChoiceRequest = { kind: 'choice'; title: string; description?: string; options: ChoiceOption[]; resolve: (value: string | null) => void };
type Request = ConfirmRequest | PromptRequest | ChoiceRequest;
export type ChoiceOption = { id: string; label: string; description?: string };

let listener: ((request: Request) => void) | null = null;

export function askConfirm(options: { title: string; description?: string; confirmLabel?: string; destructive?: boolean }): Promise<boolean> {
  if (!listener) return Promise.resolve(window.confirm(options.description ? `${options.title}\n\n${options.description}` : options.title));
  return new Promise((resolve) => listener?.({ kind: 'confirm', title: options.title, description: options.description ?? '', confirmLabel: options.confirmLabel ?? 'Confirmar', destructive: options.destructive ?? false, resolve }));
}

export function askText(options: { title: string; label?: string; description?: string; defaultValue?: string; placeholder?: string; confirmLabel?: string }): Promise<string | null> {
  if (!listener) return Promise.resolve(window.prompt(options.title, options.defaultValue ?? ''));
  return new Promise((resolve) => listener?.({ kind: 'prompt', title: options.title, label: options.label ?? options.title, description: options.description, defaultValue: options.defaultValue ?? '', placeholder: options.placeholder, confirmLabel: options.confirmLabel ?? 'Continuar', resolve }));
}

/** Escolha entre opções (cancelar devolve null). Sem host montado, usa o prompt nativo com números. */
export function askChoice(options: { title: string; description?: string; options: ChoiceOption[] }): Promise<string | null> {
  if (!listener) {
    const answer = window.prompt(`${options.title}\n${options.options.map((item, index) => `${index + 1}. ${item.label}`).join('\n')}`);
    const index = Number(answer) - 1;
    return Promise.resolve(options.options[index]?.id ?? null);
  }
  return new Promise((resolve) => listener?.({ kind: 'choice', title: options.title, description: options.description, options: options.options, resolve }));
}

export function DialogHost() {
  const [queue, setQueue] = useState<Request[]>([]);
  const [value, setValue] = useState('');
  useEffect(() => {
    listener = (request) => setQueue((current) => [...current, request]);
    return () => { listener = null; };
  }, []);
  const current = queue[0] ?? null;
  useEffect(() => setValue(current?.kind === 'prompt' ? current.defaultValue : ''), [current]);

  const finish = (result: boolean | string | null) => {
    if (!current) return;
    if (current.kind === 'confirm') current.resolve(result === true);
    else current.resolve(typeof result === 'string' ? result : null);
    setQueue((items) => items.slice(1));
  };
  if (!current) return null;
  const cancel = () => finish(current.kind === 'confirm' ? false : null);
  if (current.kind === 'choice') {
    return (
      <Modal open onOpenChange={(open) => !open && cancel()} title={current.title} description={current.description} width={460}>
        <div className="ds-choice-list" role="list">
          {current.options.map((option) => (
            <button key={option.id} type="button" role="listitem" aria-label={option.description ? `${option.label} — ${option.description}` : option.label} className="ds-choice" onClick={() => finish(option.id)}>
              <strong>{option.label}</strong>{option.description && <small>{option.description}</small>}
            </button>
          ))}
        </div>
        <div className="cx-modal-footer"><Button onClick={cancel}>Cancelar</Button></div>
      </Modal>
    );
  }
  const submit = (event: FormEvent) => { event.preventDefault(); finish(current.kind === 'confirm' ? true : value); };
  return (
    <Modal open onOpenChange={(open) => !open && cancel()} title={current.title} description={current.kind === 'confirm' ? current.description || undefined : current.description} width={460}>
      <form onSubmit={submit} className="ds-dialog-form">
        {current.kind === 'prompt' && (
          <FormField label={current.label}>
            <Input autoFocus value={value} placeholder={current.placeholder} onChange={(event) => setValue(event.target.value)} />
          </FormField>
        )}
        <div className="cx-modal-footer">
          <Button onClick={cancel}>Cancelar</Button>
          <Button type="submit" variant={current.kind === 'confirm' && current.destructive ? 'danger' : 'primary'} autoFocus={current.kind === 'confirm'}>{current.confirmLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}
