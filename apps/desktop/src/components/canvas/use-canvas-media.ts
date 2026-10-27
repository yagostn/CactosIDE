import { useCallback } from 'react';
import { captureScreenshot, fileBytes, saveMediaBytes, validateImageFile } from '../../lib/media';
import { readMediaSettings } from '../../lib/media-settings';
import { runtimeErrorMessage } from '../../lib/runtime';

type Options = {
  projectPath: string | null;
  /** Projeto SSH: as imagens ficam sempre na pasta do aplicativo (o host remoto não enxerga o disco local). */
  remote: boolean;
  addAttachment: (paths: string[]) => Promise<void>;
  onNotice: (message: string) => void;
  limit: number;
};

/** Imagens no quadro (captura de tela e Ctrl+V): vão para a pasta de mídia da Cactos e viram painéis de anexo. */
export function useCanvasMedia({ projectPath, remote, addAttachment, onNotice, limit }: Options) {
  const target = useCallback(() => {
    const settings = readMediaSettings();
    return {
      projectPath: remote ? null : projectPath,
      settings: remote ? { ...settings, attachments: { ...settings.attachments, storage: 'app' as const } } : settings,
    };
  }, [projectPath, remote]);

  const captureToBoard = useCallback(async () => {
    try {
      const where = target();
      const result = await captureScreenshot(where.settings.screenshots.defaultMode, where);
      if (result.file) await addAttachment([result.file.path]);
      else if (result.clipboard) onNotice('A ferramenta de recorte do sistema foi aberta. Selecione a área e cole a imagem no quadro com Ctrl+V.');
      // sem arquivo e sem clipboard: o usuário cancelou, não há o que avisar
    } catch (caught) {
      onNotice(runtimeErrorMessage(caught, 'Não foi possível capturar a tela.'));
    }
  }, [addAttachment, onNotice, target]);

  const pasteImages = useCallback(async (files: File[]) => {
    const where = target();
    for (const file of files.slice(0, limit)) {
      try {
        const check = await validateImageFile(file, where.settings);
        if (!check.ok) {
          onNotice(check.reason);
          continue;
        }
        const saved = await saveMediaBytes(await fileBytes(file), file.name.replace(/\.[^.]+$/, '') || 'imagem', where);
        await addAttachment([saved.path]);
      } catch (caught) {
        onNotice(runtimeErrorMessage(caught, 'Não foi possível colar a imagem.'));
      }
    }
  }, [addAttachment, limit, onNotice, target]);

  return { captureToBoard, pasteImages };
}
