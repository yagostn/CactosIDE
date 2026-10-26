import { useEffect, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Copy, FileQuestion, FileText, FolderSearch, Paperclip } from 'lucide-react';
import { runtimeErrorMessage } from '../../../lib/runtime';
import { MenuItem } from '../../shared/Menu';
import { CanvasNodeFrame } from '../CanvasNodeFrame';
import { parseComments } from '../NodeComments';
import { attachmentInfo, attachmentPreview, revealAttachment, type AttachmentInfo } from '../canvas-backend';

const formatSize = (bytes: number) => (bytes > 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : bytes > 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`);

/**
 * Anexo = REFERÊNCIA local ao arquivo (caminho + nome); o conteúdo nunca vai para o JSON do canvas
 * nem é enviado a agentes/nuvem sem ação explícita. Arquivo movido ou apagado aparece como ausente.
 */
export function AttachmentNode({ id, data, selected }: NodeProps) {
  const path = typeof data.path === 'string' ? data.path : '';
  const [info, setInfo] = useState<AttachmentInfo | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setInfo(null);
    setPreview(null);
    if (!path) return;
    void attachmentInfo(path)
      .then(async (value) => {
        if (cancelled) return;
        setInfo(value);
        if (value.exists && value.isImage) {
          const url = await attachmentPreview(path).catch(() => null);
          if (!cancelled) setPreview(url);
        }
      })
      .catch((caught) => !cancelled && setError(runtimeErrorMessage(caught, 'Não foi possível ler o anexo.')));
    return () => { cancelled = true; };
  }, [path]);

  const name = info?.name ?? (typeof data.name === 'string' ? data.name : path.split(/[\\/]/).pop() ?? 'Anexo');
  const copyPath = async () => {
    try { await navigator.clipboard.writeText(path); setMessage('Caminho copiado.'); } catch { setMessage('Não foi possível copiar.'); }
  };
  const reveal = async () => {
    try { await revealAttachment(path); } catch (caught) { setError(runtimeErrorMessage(caught, 'Não foi possível mostrar o arquivo.')); }
  };

  return (
    <CanvasNodeFrame
      id={id}
      kind="attachment"
      title={String(data.title ?? name)}
      selected={Boolean(selected)}
      icon={<Paperclip size={14} />}
      comments={parseComments(data.comments)}
      status={info && !info.exists ? 'arquivo ausente' : info ? formatSize(info.size) : undefined}
      menu={(close) => (
        <>
          <MenuItem icon={<Copy size={14} />} onSelect={() => { close(); void copyPath(); }}>Copiar caminho</MenuItem>
          <MenuItem icon={<FolderSearch size={14} />} disabled={!info?.exists} onSelect={() => { close(); void reveal(); }}>Mostrar no gerenciador de arquivos</MenuItem>
        </>
      )}
    >
      <div className="cv-attachment">
        {info && !info.exists ? (
          <div className="cv-attachment-missing" role="alert"><FileQuestion size={28} aria-hidden /><strong>Arquivo não encontrado</strong><p>Ele foi movido ou apagado. O painel guarda só o caminho:</p><code>{path}</code></div>
        ) : preview ? (
          <img src={preview} alt={`Prévia de ${name}`} />
        ) : (
          <div className="cv-attachment-card"><FileText size={32} aria-hidden /><strong title={name}>{name}</strong><small>{info?.mime ?? ''}</small></div>
        )}
        <footer><code title={path}>{path}</code>{(message || error) && <span role={error ? 'alert' : 'status'}>{error ?? message}</span>}</footer>
      </div>
    </CanvasNodeFrame>
  );
}
