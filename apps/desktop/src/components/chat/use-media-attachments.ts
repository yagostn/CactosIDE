import { useCallback, useEffect, useRef, useState } from 'react';
import { captureScreenshot, fileBytes, importMediaFile, mediaDelete, saveMediaBytes, validateImageFile, type MediaFile } from '../../lib/media';
import type { CaptureMode } from '../../lib/media-settings';
import { runtimeErrorMessage } from '../../lib/runtime';
import { useMediaSettings } from './use-media-settings';

export const MAX_IMAGES_PER_MESSAGE = 10;

export type MediaNotice = { kind: 'error' | 'info'; text: string };

/**
 * Imagens anexadas à próxima mensagem: coladas, arrastadas, escolhidas no disco ou capturadas da tela. Cada uma é
 * validada (assinatura, formato permitido, tamanho) e gravada na pasta de mídia; só caminhos dessa pasta chegam aos agentes.
 */
export function useMediaAttachments(projectPath: string | null) {
  const settings = useMediaSettings();
  const [media, setMedia] = useState<MediaFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<MediaNotice | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const push = useCallback((files: MediaFile[]) => {
    setMedia((current) => {
      const byPath = new Map(current.map((file) => [file.path, file] as const));
      for (const file of files) if (!byPath.has(file.path)) byPath.set(file.path, file);
      return [...byPath.values()].slice(0, MAX_IMAGES_PER_MESSAGE);
    });
  }, []);

  const guard = useCallback(async (job: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try { await job(); } catch (caught) { if (mounted.current) setNotice({ kind: 'error', text: runtimeErrorMessage(caught, 'Não foi possível anexar a imagem.') }); } finally { if (mounted.current) setBusy(false); }
  }, []);

  const target = { projectPath, settings };

  /** Arquivos do navegador (colar, arrastar). */
  const addFiles = useCallback((files: File[]) => guard(async () => {
    if (media.length + files.length > MAX_IMAGES_PER_MESSAGE) throw new Error(`No máximo ${MAX_IMAGES_PER_MESSAGE} imagens por mensagem.`);
    const saved: MediaFile[] = [];
    for (const file of files) {
      const check = await validateImageFile(file, settings);
      if (!check.ok) throw new Error(check.reason);
      const stem = file.name.replace(/\.[^.]+$/, '') || 'imagem';
      saved.push(await saveMediaBytes(await fileBytes(file), stem, target));
    }
    push(saved);
  }), [guard, media.length, settings, projectPath, push]);

  /** Caminhos no disco (seletor nativo ou arrastar do sistema): copiados e validados pelo backend. */
  const addPaths = useCallback((paths: string[]) => guard(async () => {
    if (media.length + paths.length > MAX_IMAGES_PER_MESSAGE) throw new Error(`No máximo ${MAX_IMAGES_PER_MESSAGE} imagens por mensagem.`);
    const saved: MediaFile[] = [];
    for (const path of paths) saved.push(await importMediaFile(path, target));
    push(saved.filter((file) => file.kind === 'image'));
  }), [guard, media.length, settings, projectPath, push]);

  const capture = useCallback((mode: CaptureMode) => guard(async () => {
    const result = await captureScreenshot(mode, target);
    if (result.file) push([result.file]);
    else if (result.clipboard) setNotice({ kind: 'info', text: 'A ferramenta de recorte do sistema foi aberta. Selecione a área e cole a imagem aqui com Ctrl+V.' });
    // sem arquivo e sem clipboard = o usuário cancelou: nada a avisar
  }), [guard, settings, projectPath, push]);

  const remove = useCallback((path: string) => {
    setMedia((current) => current.filter((file) => file.path !== path));
    // A imagem removida antes de enviar não tem mais uso: não deixamos lixo na pasta de mídia.
    void mediaDelete(path).catch(() => undefined);
  }, []);

  /** Depois do envio os arquivos ficam no histórico da conversa; só esvazia a lista. */
  const clear = useCallback(() => setMedia([]), []);
  /** Se o envio falhar, as imagens voltam para a caixa de mensagem (o usuário não perde o anexo). */
  const restore = useCallback((files: MediaFile[]) => setMedia(files), []);
  const dismiss = useCallback(() => setNotice(null), []);
  const report = useCallback((text: string) => setNotice({ kind: 'error', text }), []);

  return { media, busy, notice, addFiles, addPaths, capture, remove, clear, restore, dismiss, report };
}
