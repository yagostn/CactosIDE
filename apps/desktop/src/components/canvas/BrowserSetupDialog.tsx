import { useEffect, useState, type FormEvent } from 'react';
import { Globe2, Layers, ShieldCheck } from 'lucide-react';
import { Modal } from '../shared/Modal';
import { Button } from '../ui/Button';
import { FormField } from '../ui/FormField';
import { Input } from '../ui/Inputs';
import { STORAGE_PROFILES, validateBrowserUrl, type StorageProfile } from './browser-url';
import { DEVICE_GROUPS, DEVICE_PRESETS, findDevice, type DeviceGroup } from './browser-devices';

export type BrowserConfig = { url: string; name: string; profile: StorageProfile; device: string };

type Props = { open: boolean; initial?: Partial<BrowserConfig>; onCancel: () => void; onConfirm: (config: BrowserConfig) => void };

/** "Novo navegador": URL validada, nome opcional, mecanismo (só o suportado) e perfil de armazenamento com os efeitos explicados. */
export function BrowserSetupDialog({ open, initial, onCancel, onConfirm }: Props) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [profile, setProfile] = useState<StorageProfile>('isolated');
  const [group, setGroup] = useState<DeviceGroup>('Painel');
  const [device, setDevice] = useState('fit');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setUrl(initial?.url ?? '');
    setName(initial?.name ?? '');
    setProfile(initial?.profile ?? 'isolated');
    const initialDevice = findDevice(initial?.device);
    setGroup(initialDevice.group);
    setDevice(initialDevice.id);
    setError(null);
  }, [open, initial]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const check = validateBrowserUrl(url);
    if (!check.ok) return setError(check.error);
    onConfirm({ url: check.url, name: name.trim().slice(0, 80), profile, device });
  };

  return (
    <Modal open={open} onOpenChange={(next) => !next && onCancel()} title="Novo navegador" description="Abre sites com um WebView real do sistema, com cookies e logins no perfil que você escolher." width={640}>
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
        <FormField label="Tipo de tela" description="Define o tamanho em que o site é exibido, com moldura do aparelho. Dá para trocar depois na barra do navegador.">
          <select
            className="cx-select"
            aria-label="Tipo de tela"
            value={group}
            onChange={(event) => {
              const next = event.target.value as DeviceGroup;
              setGroup(next);
              setDevice(DEVICE_PRESETS.find((preset) => preset.group === next)?.id ?? 'fit');
            }}
          >
            {DEVICE_GROUPS.map((option) => <option key={option} value={option}>{option === 'Painel' ? 'Painel (ajusta ao tamanho do painel)' : option}</option>)}
          </select>
        </FormField>
        {group !== 'Painel' && (
          <FormField label="Tela">
            <select className="cx-select" aria-label="Tela" value={device} onChange={(event) => setDevice(event.target.value)}>
              {DEVICE_PRESETS.filter((preset) => preset.group === group).map((preset) => <option key={preset.id} value={preset.id}>{`${preset.label} · ${preset.width}×${preset.height}`}</option>)}
            </select>
          </FormField>
        )}
        <fieldset className="cv-profiles">
          <legend>Armazenamento de cookies e logins</legend>
          <div className="cv-profile-grid">
            {STORAGE_PROFILES.map((option) => {
              const Icon = option.id === 'isolated' ? ShieldCheck : option.id === 'workspace' ? Layers : Globe2;
              return (
                <label key={option.id} className="cv-profile" data-selected={profile === option.id || undefined}>
                  <input type="radio" name="storage" value={option.id} checked={profile === option.id} onChange={() => setProfile(option.id)} />
                  <Icon size={18} aria-hidden />
                  <span><strong>{option.label}</strong><small>{option.description}</small></span>
                  {option.id === 'isolated' && <em className="cv-profile-badge">Recomendado</em>}
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="cx-modal-footer">
          <Button onClick={onCancel}>Cancelar</Button>
          <Button type="submit" variant="primary">Abrir navegador</Button>
        </div>
      </form>
    </Modal>
  );
}
