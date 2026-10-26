import { useMemo, useState } from 'react';
import { inspectVscodeSettings, type VscodeImportPreview } from '../../lib/runtime';
import { askConfirm } from '../shared/dialogs';
import type { Preferences } from './preferences';
import { mapVscodeSettings, snapshotFor, VSCODE_COMPAT } from './vscode-import';

type Update = <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;

/** Importação granular: lê o settings.json local, mostra antes → depois, aplica só o selecionado e permite desfazer. */
export function VscodeImportPanel({ preferences, update }: { preferences: Preferences; update: Update }) {
  const [preview, setPreview] = useState<VscodeImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState<Partial<Preferences> | null>(null);
  const items = useMemo(() => (preview?.found && !preview.parseError ? mapVscodeSettings(preview.supported, preferences) : []), [preview, preferences]);

  const detect = async () => {
    setBusy(true);
    setMessage('');
    try {
      const next = await inspectVscodeSettings();
      setPreview(next);
      setSelected(new Set(mapVscodeSettings(next.supported, preferences).filter((item) => item.changed).map((item) => item.id)));
    } catch (error) {
      setPreview(null);
      setMessage(error instanceof Error ? error.message : 'Não foi possível ler a configuração do VS Code.');
    } finally {
      setBusy(false);
    }
  };

  const chosen = items.filter((item) => selected.has(item.id));
  const apply = async () => {
    if (!chosen.length) return;
    const ok = await askConfirm({ title: `Aplicar ${chosen.length} configuração(ões) do VS Code?`, description: chosen.map((item) => `${item.label}: ${item.from} → ${item.to}`).join('\n'), confirmLabel: 'Aplicar' });
    if (!ok) return;
    setUndo(snapshotFor(chosen, preferences));
    for (const item of chosen) for (const [key, value] of Object.entries(item.patch)) update(key as keyof Preferences, value as never);
    setMessage(`${chosen.length} configuração(ões) aplicada(s). Nenhuma extensão foi instalada.`);
  };
  const revert = () => {
    if (!undo) return;
    for (const [key, value] of Object.entries(undo)) update(key as keyof Preferences, value as never);
    setUndo(null);
    setMessage('Importação desfeita.');
  };

  return (
    <section className="settings-import-block">
      <div className="settings-import-heading">
        <div>
          <div className="settings-setting-title">Importar do VS Code</div>
          <p className="settings-setting-description">Lemos apenas o settings.json local. Escolha item a item o que aplicar.</p>
        </div>
        <button type="button" onClick={() => void detect()} disabled={busy} className="settings-reset-button">{busy ? 'Detectando…' : preview ? 'Detectar novamente' : 'Detectar configuração'}</button>
      </div>
      {preview && !preview.found && <p className="settings-help">Nenhum settings.json do VS Code foi encontrado neste dispositivo.</p>}
      {preview?.parseError && <p className="settings-import-error">{preview.parseError}</p>}
      {preview?.found && !preview.parseError && (
        <div className="settings-import-preview">
          <p><strong>Fonte:</strong> <code title={preview.settingsPath ?? undefined}>{preview.settingsPath}</code></p>
          {items.length === 0 ? <p>Nenhuma configuração compatível encontrada.</p> : (
            <ul className="vi-list" aria-label="Configurações encontradas">
              {items.map((item) => (
                <li key={item.id}>
                  <label className="fr-check">
                    <input type="checkbox" checked={selected.has(item.id)} onChange={(event) => setSelected((previous) => { const next = new Set(previous); if (event.target.checked) next.add(item.id); else next.delete(item.id); return next; })} />
                    <span><strong>{item.label}</strong>: {item.changed ? <>{item.from} → <b>{item.to}</b></> : <em>já é {item.to}</em>}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="vi-actions">
            <button type="button" className="settings-reset-button" disabled={chosen.length === 0} onClick={() => void apply()}>Aplicar selecionadas ({chosen.length})</button>
            {undo && <button type="button" className="settings-reset-button" onClick={revert}>Desfazer importação</button>}
          </div>
        </div>
      )}
      {message && <p className="settings-help" role="status">{message}</p>}
      <table className="vi-matrix" aria-label="Compatibilidade com o VS Code">
        <tbody>
          {VSCODE_COMPAT.map((row) => (
            <tr key={row.kind}><th scope="row">{row.kind}</th><td><span className="fr-badge" data-tone={row.status === 'Importável' ? 'ok' : 'muted'}>{row.status}</span></td><td>{row.detail}</td></tr>
          ))}
        </tbody>
      </table>
      {preview?.extensionCount ? <p className="settings-help">{preview.extensionCount} pasta(s) de extensões encontrada(s) — apenas contadas, nunca lidas, copiadas ou instaladas.</p> : null}
    </section>
  );
}
