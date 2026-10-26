import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Search, X } from 'lucide-react';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className = '', ...rest }, ref) {
  return <input ref={ref} className={`cx-input ${className}`.trim()} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className = '', ...rest }, ref) {
  return <textarea ref={ref} className={`cx-input ds-textarea ${className}`.trim()} {...rest} />;
});

type SearchInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'type'> & { value: string; onValueChange: (value: string) => void; label: string };

/** Campo de busca com ícone e botão limpar (Esc também limpa). */
export function SearchInput({ value, onValueChange, label, className = '', ...rest }: SearchInputProps) {
  return (
    <div className={`ds-search ${className}`.trim()}>
      <Search size={14} aria-hidden />
      <input type="search" aria-label={label} value={value} onChange={(event) => onValueChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape' && value) { event.preventDefault(); onValueChange(''); } }} {...rest} />
      {value && <button type="button" aria-label="Limpar busca" onClick={() => onValueChange('')}><X size={12} aria-hidden /></button>}
    </div>
  );
}

type SelectProps = InputHTMLAttributes<HTMLSelectElement> & { children: React.ReactNode; value?: string | number };
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ className = '', children, ...rest }, ref) {
  return <select ref={ref} className={`cx-select ${className}`.trim()} {...(rest as object)}>{children}</select>;
});
