import { useEffect, useState, type DragEvent, type RefObject } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { IMAGE_EXTENSIONS, hasNonImageFiles, imagesFromTransfer } from '../../lib/media';
import { isTauriRuntime } from '../../lib/runtime';

type Handlers = {
  onFiles: (files: File[]) => void;
  onPaths: (paths: string[]) => void;
  onUnsupported: (message: string) => void;
};

const UNSUPPORTED = 'Só imagens (PNG, JPEG, GIF ou WebP) podem ser anexadas por arrastar e soltar. Para outros arquivos, use “Arquivo do projeto”.';

/** Arrastar e soltar imagens sobre o campo de mensagem: HTML5 (navegador/testes) e o evento nativo do Tauri (desktop). */
export function useComposerDrop(ref: RefObject<HTMLElement | null>, { onFiles, onPaths, onUnsupported }: Handlers) {
  const [over, setOver] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const inside = (x: number, y: number) => {
      const rect = ref.current?.getBoundingClientRect();
      if (!rect) return false;
      const px = x / window.devicePixelRatio;
      const py = y / window.devicePixelRatio;
      return px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom;
    };
    let webview: ReturnType<typeof getCurrentWebview>;
    try {
      webview = getCurrentWebview();
    } catch {
      return; // sem a API nativa do Tauri (ex.: testes): só o arrastar HTML5 funciona
    }
    void webview
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === 'leave') return setOver(false);
        const hit = 'position' in payload && inside(payload.position.x, payload.position.y);
        if (payload.type === 'over' || payload.type === 'enter') return setOver(hit);
        setOver(false);
        if (payload.type !== 'drop' || !hit) return;
        const images = payload.paths.filter((path) => IMAGE_EXTENSIONS.includes(path.split('.').pop()?.toLowerCase() ?? ''));
        if (images.length) onPaths(images);
        if (images.length < payload.paths.length) onUnsupported(UNSUPPORTED);
      })
      .then((cleanup) => (disposed ? cleanup() : (unlisten = cleanup)))
      .catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [ref, onPaths, onUnsupported]);

  const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  return {
    over,
    dragProps: {
      onDragEnter: (event: DragEvent) => { if (carriesFiles(event)) { event.preventDefault(); setOver(true); } },
      onDragOver: (event: DragEvent) => { if (carriesFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } },
      onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); },
      onDrop: (event: DragEvent) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        setOver(false);
        const images = imagesFromTransfer(event.dataTransfer);
        if (images.length) onFiles(images);
        if (hasNonImageFiles(event.dataTransfer) || (images.length === 0 && (event.dataTransfer?.files.length ?? 0) > 0)) onUnsupported(UNSUPPORTED);
      },
    },
  };
}
