import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ save: vi.fn(), importFile: vi.fn(), capture: vi.fn(), del: vi.fn() }));
vi.mock('../../lib/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/media')>()),
  saveMediaBytes: mocks.save, importMediaFile: mocks.importFile, captureScreenshot: mocks.capture, mediaDelete: mocks.del,
}));

import type { MediaFile } from '../../lib/media';
import { MAX_IMAGES_PER_MESSAGE, useMediaAttachments } from './use-media-attachments';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
const png = (name = 'foto.png') => new File([new Uint8Array(PNG)], name, { type: 'image/png' });
const media = (name: string, kind: 'image' | 'audio' = 'image'): MediaFile => ({ path: `/m/${name}`, name, mime: kind === 'image' ? 'image/png' : 'audio/wav', kind, size: 16 });

describe('anexos de imagem do chat', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.del.mockResolvedValue(true);
    mocks.save.mockImplementation(async (_bytes: Uint8Array, hint: string) => media(`${hint}.png`));
    localStorage.clear();
  });

  it('imagem colada/arrastada é validada, salva com o nome-base e vira anexo', async () => {
    const { result } = renderHook(() => useMediaAttachments('/work/app'));
    await act(async () => { await result.current.addFiles([png('print da tela.png')]); });
    expect(mocks.save).toHaveBeenCalledWith(expect.any(Uint8Array), 'print da tela', expect.objectContaining({ projectPath: '/work/app' }));
    expect(result.current.media.map((file) => file.name)).toEqual(['print da tela.png']);
    expect(result.current.notice).toBeNull();
  });

  it('arquivo que não é imagem (mesmo com .png) é recusado e nada é gravado', async () => {
    const { result } = renderHook(() => useMediaAttachments(null));
    const fake = new File([new TextEncoder().encode('#!/bin/sh\nrm -rf /')], 'foto.png', { type: 'image/png' });
    await act(async () => { await result.current.addFiles([fake]); });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(result.current.media).toEqual([]);
    expect(result.current.notice).toMatchObject({ kind: 'error', text: expect.stringContaining('não é uma imagem') });
  });

  it('respeita o limite de imagens por mensagem e não duplica o mesmo arquivo', async () => {
    mocks.importFile.mockImplementation(async (path: string) => media(path.split('/').pop() as string));
    const { result } = renderHook(() => useMediaAttachments(null));
    await act(async () => { await result.current.addPaths(Array.from({ length: MAX_IMAGES_PER_MESSAGE }, (_, i) => `/Users/a/${i}.png`)); });
    expect(result.current.media).toHaveLength(MAX_IMAGES_PER_MESSAGE);
    await act(async () => { await result.current.addPaths(['/Users/a/extra.png']); });
    expect(result.current.media).toHaveLength(MAX_IMAGES_PER_MESSAGE);
    expect(result.current.notice?.text).toMatch(/No máximo 10 imagens/);
    act(() => result.current.clear());
    await act(async () => { await result.current.addPaths(['/Users/a/x.png', '/Users/a/x.png']); });
    expect(result.current.media).toHaveLength(1);
  });

  it('caminhos do disco passam pelo backend (que valida o conteúdo) e áudio não vira anexo de imagem', async () => {
    mocks.importFile.mockResolvedValueOnce(media('voz.wav', 'audio')).mockResolvedValueOnce(media('ok.png'));
    const { result } = renderHook(() => useMediaAttachments(null));
    await act(async () => { await result.current.addPaths(['/a/voz.wav', '/a/ok.png']); });
    expect(result.current.media.map((file) => file.name)).toEqual(['ok.png']);
    mocks.importFile.mockRejectedValueOnce(new Error('formato não suportado (use PNG, JPEG, GIF, WebP ou WAV)'));
    await act(async () => { await result.current.addPaths(['/a/x.exe']); });
    expect(result.current.notice).toMatchObject({ kind: 'error', text: expect.stringContaining('formato não suportado') });
  });

  it('captura de tela: anexa o arquivo; cancelar não avisa; ferramenta do sistema orienta a colar', async () => {
    const { result } = renderHook(() => useMediaAttachments('/work/app'));
    mocks.capture.mockResolvedValueOnce({ file: media('captura.png'), clipboard: false });
    await act(async () => { await result.current.capture('region'); });
    expect(mocks.capture).toHaveBeenCalledWith('region', expect.objectContaining({ projectPath: '/work/app' }));
    expect(result.current.media.map((file) => file.name)).toEqual(['captura.png']);
    mocks.capture.mockResolvedValueOnce({ file: null, clipboard: false });
    await act(async () => { await result.current.capture('screen'); });
    expect(result.current.notice).toBeNull();
    mocks.capture.mockResolvedValueOnce({ file: null, clipboard: true });
    await act(async () => { await result.current.capture('window'); });
    expect(result.current.notice).toMatchObject({ kind: 'info', text: expect.stringContaining('Ctrl+V') });
    mocks.capture.mockRejectedValueOnce(new Error('a captura falhou: sem permissão de gravação de tela'));
    await act(async () => { await result.current.capture('screen'); });
    expect(result.current.notice).toMatchObject({ kind: 'error', text: expect.stringContaining('gravação de tela') });
  });

  it('remover apaga o arquivo do disco; limpar (após enviar) e restaurar (envio falhou) não apagam', async () => {
    const { result } = renderHook(() => useMediaAttachments(null));
    mocks.importFile.mockResolvedValueOnce(media('a.png')).mockResolvedValueOnce(media('b.png'));
    await act(async () => { await result.current.addPaths(['/a/a.png', '/a/b.png']); });
    act(() => result.current.remove('/m/a.png'));
    expect(mocks.del).toHaveBeenCalledWith('/m/a.png');
    expect(result.current.media.map((file) => file.name)).toEqual(['b.png']);
    const kept = result.current.media;
    act(() => result.current.clear());
    expect(result.current.media).toEqual([]);
    expect(mocks.del).toHaveBeenCalledTimes(1);
    act(() => result.current.restore(kept));
    expect(result.current.media).toEqual(kept);
  });

  it('indica ocupado durante a operação e permite dispensar o aviso', async () => {
    let release: (value: MediaFile) => void = () => undefined;
    mocks.importFile.mockReturnValueOnce(new Promise<MediaFile>((resolve) => { release = resolve; }));
    const { result } = renderHook(() => useMediaAttachments(null));
    let pending: Promise<void> = Promise.resolve();
    act(() => { pending = result.current.addPaths(['/a/a.png']); });
    await waitFor(() => expect(result.current.busy).toBe(true));
    await act(async () => { release(media('a.png')); await pending; });
    expect(result.current.busy).toBe(false);
    act(() => result.current.report('algo deu errado'));
    expect(result.current.notice?.text).toBe('algo deu errado');
    act(() => result.current.dismiss());
    expect(result.current.notice).toBeNull();
  });
});
