import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeMediaSettings } from './media-settings';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), save: vi.fn(), open: vi.fn(), tauri: { value: true } }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: mocks.save, open: mocks.open }));
vi.mock('./runtime', () => ({ get isTauriRuntime() { return mocks.tauri.value; } }));

import { captureScreenshot, hasNonImageFiles, imageSupport, imagesFromTransfer, importMediaFile, pickImages, saveMediaAs, saveMediaBytes, sniffMime, validateImageFile, type MediaFile } from './media';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
const JPG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1];
const file = (bytes: number[], name = 'a.png', type = 'image/png') => new File([new Uint8Array(bytes)], name, { type });
const settings = normalizeMediaSettings({});
const target = { projectPath: '/work/app', settings };

describe('mídia no front-end', () => {
  beforeEach(() => { mocks.invoke.mockReset(); mocks.save.mockReset(); mocks.open.mockReset(); mocks.tauri.value = true; });

  it('reconhece imagens pela assinatura, não pelo nome ou tipo declarado', () => {
    expect(sniffMime(new Uint8Array(PNG))).toBe('image/png');
    expect(sniffMime(new Uint8Array(JPG))).toBe('image/jpeg');
    expect(sniffMime(new TextEncoder().encode('GIF89a......'))).toBe('image/gif');
    expect(sniffMime(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffMime(new TextEncoder().encode('#!/bin/sh\nrm -rf /'))).toBeNull();
    expect(sniffMime(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffMime(new Uint8Array(0))).toBeNull();
  });

  it('valida arquivo: vazio, grande demais, não-imagem renomeada e formato desativado', async () => {
    expect(await validateImageFile(file(PNG), settings)).toEqual({ ok: true, mime: 'image/png' });
    expect(await validateImageFile(file([]), settings)).toMatchObject({ ok: false, reason: expect.stringContaining('vazio') });
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'grande.png', { type: 'image/png' });
    expect(await validateImageFile(big, normalizeMediaSettings({ attachments: { maxMb: 2 } }))).toMatchObject({ ok: false, reason: expect.stringContaining('limite é 2 MB') });
    const script = file([...new TextEncoder().encode('#!/bin/sh\necho oi')], 'foto.png', 'image/png');
    expect(await validateImageFile(script, settings)).toMatchObject({ ok: false, reason: expect.stringContaining('não é uma imagem') });
    expect(await validateImageFile(file(JPG, 'x.jpg', 'image/jpeg'), normalizeMediaSettings({ attachments: { formats: ['png'] } }))).toMatchObject({ ok: false, reason: expect.stringContaining('JPEG está desativado') });
  });

  it('colar/soltar: só imagens, por items ou files; avisa quando há outros arquivos', () => {
    const image = file(PNG);
    const text = new File(['oi'], 'a.txt', { type: 'text/plain' });
    const viaItems = { items: [{ kind: 'file', type: 'image/png', getAsFile: () => image }, { kind: 'string', type: 'text/plain', getAsFile: () => null }], files: [] } as unknown as DataTransfer;
    expect(imagesFromTransfer(viaItems)).toEqual([image]);
    const viaFiles = { items: [], files: [image, text] } as unknown as DataTransfer;
    expect(imagesFromTransfer(viaFiles)).toEqual([image]);
    expect(hasNonImageFiles(viaFiles)).toBe(true);
    expect(hasNonImageFiles(viaItems)).toBe(false);
    expect(imagesFromTransfer(null)).toEqual([]);
  });

  it('salvar/importar/capturar chamam o backend com o local, o projeto e o limite configurados', async () => {
    mocks.invoke.mockResolvedValue({ path: '/m/a.png', name: 'a.png', mime: 'image/png', kind: 'image', size: 16 });
    await saveMediaBytes(new Uint8Array(PNG), 'tela', target);
    expect(mocks.invoke).toHaveBeenLastCalledWith('media_save_bytes', expect.objectContaining({ hint: 'tela', projectPath: '/work/app', storage: 'app', maxMb: 10, dataBase64: expect.any(String) }));
    await importMediaFile('/Users/a/foto.png', { projectPath: null, settings: normalizeMediaSettings({ attachments: { storage: 'project', maxMb: 3 } }) });
    expect(mocks.invoke).toHaveBeenLastCalledWith('media_import_file', { path: '/Users/a/foto.png', projectPath: null, storage: 'project', maxMb: 3 });
    mocks.invoke.mockResolvedValue({ file: null, clipboard: true });
    expect(await captureScreenshot('region', target)).toEqual({ file: null, clipboard: true });
    expect(mocks.invoke).toHaveBeenLastCalledWith('media_capture_screenshot', { mode: 'region', projectPath: '/work/app', storage: 'app', maxMb: 10 });
  });

  it('fora do desktop as operações recusam com mensagem clara (nada é simulado)', async () => {
    mocks.tauri.value = false;
    await expect(saveMediaBytes(new Uint8Array(PNG), 'x', target)).rejects.toThrow(/janela desktop/);
    await expect(captureScreenshot('screen', target)).rejects.toThrow(/janela desktop/);
    expect(await pickImages()).toEqual([]);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('seletor de imagens devolve os caminhos escolhidos (um ou vários) ou nada', async () => {
    mocks.open.mockResolvedValueOnce(['/a.png', '/b.jpg']).mockResolvedValueOnce('/c.webp').mockResolvedValueOnce(null);
    expect(await pickImages()).toEqual(['/a.png', '/b.jpg']);
    expect(await pickImages()).toEqual(['/c.webp']);
    expect(await pickImages()).toEqual([]);
    expect(mocks.open).toHaveBeenCalledWith(expect.objectContaining({ multiple: true, filters: [expect.objectContaining({ extensions: expect.arrayContaining(['png', 'jpg', 'webp']) })] }));
  });

  const media: MediaFile = { path: '/m/captura.png', name: 'captura.png', mime: 'image/png', kind: 'image', size: 10 };

  it('salvar como: cancelar no seletor não faz nada; arquivo existente só é sobrescrito se o usuário confirmar', async () => {
    mocks.save.mockResolvedValueOnce(null);
    expect(await saveMediaAs(media, async () => true)).toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalled();
    mocks.save.mockResolvedValue('/Users/a/Downloads/captura.png');
    mocks.invoke.mockRejectedValueOnce(new Error('já existe um arquivo neste caminho: /Users/a/Downloads/captura.png'));
    const refuse = vi.fn(async () => false);
    expect(await saveMediaAs(media, refuse)).toBeNull();
    expect(refuse).toHaveBeenCalled();
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    mocks.invoke.mockReset();
    mocks.invoke.mockRejectedValueOnce(new Error('já existe um arquivo neste caminho')).mockResolvedValueOnce(undefined);
    expect(await saveMediaAs(media, async () => true)).toBe('/Users/a/Downloads/captura.png');
    expect(mocks.invoke).toHaveBeenLastCalledWith('media_export', { source: '/m/captura.png', destination: '/Users/a/Downloads/captura.png', overwrite: true });
    mocks.invoke.mockReset();
    mocks.invoke.mockRejectedValueOnce(new Error('a pasta de destino não existe'));
    await expect(saveMediaAs(media, async () => true)).rejects.toThrow(/pasta de destino/);
  });

  it('capacidade por agente vem do backend; desconhecido = sem suporte', () => {
    const support = [{ agentId: 'codex', image: 'flag' as const, note: '' }, { agentId: 'grok', image: 'none' as const, note: '' }];
    expect(imageSupport(support, 'codex')).toBe('flag');
    expect(imageSupport(support, 'grok')).toBe('none');
    expect(imageSupport(support, 'desconhecido')).toBe('none');
    expect(imageSupport([], 'codex')).toBe('none');
  });
});
