import { useEffect, useRef, useState } from 'react';
import { AudioLines, FileImage, Loader2, X } from 'lucide-react';
import { formatBytes, mediaPreview, saveMediaAs, type MediaFile } from '../../lib/media';
import { isTauriRuntime, runtimeErrorMessage } from '../../lib/runtime';
import { Modal } from '../shared/Modal';
import { askConfirm } from '../shared/dialogs';
import { Button } from '../ui/Button';

/** Miniatura sob demanda: a imagem só é lida do disco quando o chip aparece. */
export function useMediaPreview(file: MediaFile | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!file || !isTauriRuntime) return;
    let cancelled = false;
    void mediaPreview(file.path).then((value) => { if (!cancelled) setUrl(value); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [file]);
  return url;
}

type ChipProps = { file: MediaFile; onRemove?: () => void; onOpen: (file: MediaFile) => void };

export function MediaChip({ file, onRemove, onOpen }: ChipProps) {
  const url = useMediaPreview(file);
  return (
    <span className="chat-media-chip" data-kind={file.kind}>
      <button type="button" className="chat-media-open" aria-label={`Visualizar ${file.name}`} title={`${file.name} · ${formatBytes(file.size)}`} onClick={() => onOpen(file)}>
        {file.kind === 'audio' ? <AudioLines size={18} aria-hidden /> : url ? <img src={url} alt="" /> : <FileImage size={18} aria-hidden />}
      </button>
      {onRemove && <button type="button" className="chat-media-remove" aria-label={`Remover ${file.name}`} onClick={onRemove}><X size={11} aria-hidden /></button>}
    </span>
  );
}

/** Prévia ampliada com "Salvar como…" (baixar/exportar) e o caminho do arquivo. */
export function MediaPreviewDialog({ file, onClose }: { file: MediaFile | null; onClose: () => void }) {
  const url = useMediaPreview(file);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => setMessage(null), [file]);

  const saveAs = async () => {
    if (!file) return;
    setSaving(true);
    try {
      const destination = await saveMediaAs(file, () => askConfirm({ title: 'Substituir o arquivo existente?', description: 'Já existe um arquivo com esse nome no destino escolhido.', confirmLabel: 'Substituir', destructive: true }));
      if (mounted.current && destination) setMessage({ ok: true, text: `Salvo em ${destination}` });
    } catch (caught) {
      if (mounted.current) setMessage({ ok: false, text: runtimeErrorMessage(caught, 'Não foi possível salvar o arquivo.') });
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <Modal open={file !== null} onOpenChange={(next) => !next && onClose()} title={file?.name ?? 'Anexo'} description={file ? `${file.mime} · ${formatBytes(file.size)}` : undefined} width={720}>
      {file && (
        <div className="chat-media-preview">
          {file.kind === 'image' ? (url ? <img src={url} alt={`Prévia de ${file.name}`} /> : <p className="ag-muted"><Loader2 size={13} className="fr-spin" aria-hidden /> Carregando prévia…</p>) : <AudioPlayer file={file} />}
          <code className="chat-media-path" title={file.path}>{file.path}</code>
          {message && <p role={message.ok ? 'status' : 'alert'} className={message.ok ? 'ag-muted' : 'cx-form-error'}>{message.text}</p>}
          <div className="cx-modal-footer cx-modal-footer--split">
            <Button onClick={onClose}>Fechar</Button>
            <span className="ds-spacer" />
            <Button variant="primary" onClick={() => void saveAs()} disabled={saving || !isTauriRuntime}>{saving ? 'Salvando…' : 'Salvar como…'}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Reprodução do áudio gravado (WAV) a partir da própria pasta de mídia. */
function AudioPlayer({ file }: { file: MediaFile }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void mediaPreview(file.path).then((value) => { if (!cancelled) setSrc(value); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [file.path]);
  return src ? <audio controls src={src} aria-label={`Reproduzir ${file.name}`} /> : <p className="ag-muted">Carregando áudio…</p>;
}
