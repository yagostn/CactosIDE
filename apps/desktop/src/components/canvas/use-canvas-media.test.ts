import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeMediaSettings, writeMediaSettings } from '../../lib/media-settings';

const mocks = vi.hoisted(() => ({ capture: vi.fn(), save: vi.fn() }));
vi.mock('../../lib/media', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/media')>()), captureScreenshot: mocks.capture, saveMediaBytes: mocks.save }));

import { useCanvasMedia } from './use-canvas-media';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
const png = (name = 'cola.png') => new File([new Uint8Array(PNG)], name, { type: 'image/png' });
const file = (name: string) => ({ path: `/m/${name}`, name, mime: 'image/png', kind: 'image' as const, size: 16 });

const setup = (over: Partial<Parameters<typeof useCanvasMedia>[0]> = {}) => {
  const addAttachment = vi.fn<(paths: string[]) => Promise<void>>(async () => undefined);
  const onNotice = vi.fn();
  const view = renderHook(() => useCanvasMedia({ projectPath: '/work/app', remote: false, addAttachment, onNotice, limit: 3, ...over }));
  return { ...view, addAttachment, onNotice };
};

describe('imagens no quadro do Canvas', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.capture.mockReset();
    mocks.save.mockReset().mockImplementation(async (_b: Uint8Array, hint: string) => file(`${hint}.png`));
  });

  it('captura usa o modo padrão das configurações e cria um painel de anexo com a imagem', async () => {
    writeMediaSettings(normalizeMediaSettings({ screenshots: { defaultMode: 'screen' } }));
    mocks.capture.mockResolvedValue({ file: file('captura.png'), clipboard: false });
    const { result, addAttachment, onNotice } = setup();
    await result.current.captureToBoard();
    expect(mocks.capture).toHaveBeenCalledWith('screen', expect.objectContaining({ projectPath: '/work/app' }));
    expect(addAttachment).toHaveBeenCalledWith(['/m/captura.png']);
    expect(onNotice).not.toHaveBeenCalled();
  });

  it('captura cancelada não faz nada; ferramenta do sistema orienta a colar; erro mostra o motivo', async () => {
    const { result, addAttachment, onNotice } = setup();
    mocks.capture.mockResolvedValueOnce({ file: null, clipboard: false });
    await result.current.captureToBoard();
    expect(addAttachment).not.toHaveBeenCalled();
    expect(onNotice).not.toHaveBeenCalled();
    mocks.capture.mockResolvedValueOnce({ file: null, clipboard: true });
    await result.current.captureToBoard();
    expect(onNotice).toHaveBeenLastCalledWith(expect.stringContaining('cole a imagem no quadro com Ctrl+V'));
    mocks.capture.mockRejectedValueOnce(new Error('a captura falhou: permissão de gravação de tela'));
    await result.current.captureToBoard();
    expect(onNotice).toHaveBeenLastCalledWith(expect.stringContaining('permissão de gravação de tela'));
  });

  it('projeto remoto (SSH) nunca guarda a imagem no projeto: força a pasta do aplicativo', async () => {
    writeMediaSettings(normalizeMediaSettings({ attachments: { storage: 'project' } }));
    mocks.capture.mockResolvedValue({ file: file('c.png'), clipboard: false });
    const { result } = setup({ remote: true, projectPath: 'ssh://vps/app' });
    await result.current.captureToBoard();
    const [, where] = mocks.capture.mock.calls[0];
    expect(where.projectPath).toBeNull();
    expect(where.settings.attachments.storage).toBe('app');
  });

  it('colar imagens: valida, salva e cria um painel por imagem (até o limite); inválidas só avisam', async () => {
    const { result, addAttachment, onNotice } = setup();
    const fake = new File([new TextEncoder().encode('#!/bin/sh\nrm -rf /')], 'x.png', { type: 'image/png' });
    await result.current.pasteImages([png('a.png'), fake, png('b.png'), png('c.png'), png('d.png')]);
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining('não é uma imagem'));
    expect(mocks.save).toHaveBeenCalledTimes(2); // limite de 3 arquivos examinados: a, fake, b
    expect(addAttachment.mock.calls.map((call) => call[0])).toEqual([['/m/a.png'], ['/m/b.png']]);
  });

  it('falha ao salvar vira aviso e não derruba as demais', async () => {
    mocks.save.mockRejectedValueOnce(new Error('o arquivo excede o limite')).mockImplementation(async (_b: Uint8Array, hint: string) => file(`${hint}.png`));
    const { result, addAttachment, onNotice } = setup();
    await result.current.pasteImages([png('a.png'), png('b.png')]);
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining('excede o limite'));
    expect(addAttachment).toHaveBeenCalledWith(['/m/b.png']);
  });
});
