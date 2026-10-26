import { useEffect, useState, type FormEvent } from 'react';
import { Modal } from '../shared/Modal';
import { Button } from '../ui/Button';
import { FormField } from '../ui/FormField';
import { Input } from '../ui/Inputs';
import { STORAGE_PROFILES, validateBrowserUrl, type StorageProfile } from './browser-url';

export type BrowserConfig = { url: string; name: string; profile: StorageProfile };

type Props = { open: boolean; initial?: Partial<BrowserConfig>; onCancel: () => void; onConfirm: (config: BrowserConfig) => void };

/** "Novo navegador": URL validada, nome opcional, mecanismo (só o suportado) e perfil de armazenamento com os efeitos explicados. */
export function BrowserSetupDialog({ open, initial, onCancel, onConfirm }: Props) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [profile, setProfile] = useState<StorageProfile>('isolated');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setUrl(initial?.url ?? '');
    setName(initial?.name ?? '');
    setProfile(initial?.profile ?? 'isolated');
    setError(null);
  }, [open, initial]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const check = validateBrowserUrl(url);
    if (!check.ok) return setError(check.error);
    onConfirm({ url: check.url, name: name.trim().slice(0, 80), profile });
  };

  return (
    <Modal open={open} onOpenChange={(next) => !next && onCancel()} title="Novo navegador" description="Abre sites com um WebView real do sistema, com cookies e logins no perfil que você escolher." width={520}>
      <form onSubmit={submit} className="ds-dialog-form">
        <FormField label="URL" error={error}>
          <Input autoFocus value={url} placeholder="https://exemplo.com" inputMode="url" onChange={(event) => { setUrl(event.target.value); setError(null); }} />
        </FormField>
        <FormField label="Nome (opcional)">
          <Input value={name} maxLength={80} placeholder="Documentação, Preview…" onChange={(event) => setName(event.target.value)} />
        </FormField>
        <FormField label="Mecanismo" description="O Cactos usa o WebView do sistema (WebKit no macOS, WebView2 no Windows). Não há outros mecanismos nem troca de agente de usuário.">
          <select className="cx-select" disabled value="webview"><option value="webview">WebView do sistema</option></select>
        </FormField>
        <fieldset className="cv-profiles">
          <legend>Armazenamento</legend>
          {STORAGE_PROFILES.map((option) => (
            <label key={option.id} className="cv-profile" data-selected={profile === option.id || undefined}>
              <input type="radio" name="storage" value={option.id} checked={profile === option.id} onChange={() => setProfile(option.id)} />
              <span><strong>{option.label}</strong><small>{option.description}</small></span>
            </label>
          ))}
        </fieldset>
        <div className="cx-modal-footer">
          <Button onClick={onCancel}>Cancelar</Button>
          <Button type="submit" variant="primary">Abrir navegador</Button>
        </div>
      </form>
    </Modal>
  );
}
