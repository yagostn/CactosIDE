import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  write: vi.fn(),
  voice: { state: 'idle' as 'idle' | 'recording' | 'transcribing', level: 0, seconds: 0, toggle: vi.fn(), pressStart: vi.fn(), pressEnd: vi.fn(), cancel: vi.fn() },
  setPrompt: null as null | ((value: string) => void),
  save: vi.fn(), pick: vi.fn(), importFile: vi.fn(), capture: vi.fn(), validate: vi.fn(),
}));
vi.mock('../../lib/platform', () => ({ isMac: true, modKey: '⌘', desktopOs: 'macos' }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), writeTerminal: m.write, isTauriRuntime: true }));
vi.mock('../chat/use-voice-message', () => ({
  useVoiceMessage: (options: { setPrompt: (value: string) => void }) => { m.setPrompt = options.setPrompt; return m.voice; },
}));
vi.mock('../../lib/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/media')>()),
  saveMediaBytes: m.save, pickImages: m.pick, importMediaFile: m.importFile, captureScreenshot: m.capture, validateImageFile: m.validate, fileBytes: async () => new Uint8Array([1]),
}));

import { pathToken, sanitizeSpoken, useTerminalMedia } from './use-terminal-media';

const key = (type: 'keydown' | 'keyup', code: string, extra: Partial<KeyboardEventInit> = {}) => new KeyboardEvent(type, { code, ...extra });
const setup = (options: { remote?: boolean; session?: string | null } = {}) => {
  const sessionRef = { current: options.session === undefined ? 'term-1' : options.session };
  return renderHook(() => useTerminalMedia({ sessionRef, projectPath: '/work/app', remote: options.remote ?? false, flavor: 'posix' }));
};

describe('voz e imagens no terminal', () => {
  beforeEach(() => {
    localStorage.clear();
    m.write.mockReset().mockResolvedValue(undefined);
    Object.assign(m.voice, { state: 'idle', level: 0, seconds: 0 });
    for (const fn of [m.voice.toggle, m.voice.pressStart, m.voice.pressEnd, m.voice.cancel]) fn.mockReset();
    m.save.mockReset().mockResolvedValue({ path: '/data/media/print 1.png', name: 'print 1.png', mime: 'image/png', kind: 'image', size: 1 });
    m.validate.mockReset().mockResolvedValue({ ok: true, mime: 'image/png' });
    m.pick.mockReset().mockResolvedValue(['/Users/a/foto.png']);
    m.importFile.mockReset().mockResolvedValue({ path: '/data/media/foto.png', name: 'foto.png', mime: 'image/png', kind: 'image', size: 1 });
    m.capture.mockReset().mockResolvedValue({ file: { path: '/data/media/captura.png', name: 'captura.png', mime: 'image/png', kind: 'image', size: 1 }, clipboard: false });
  });

  it('limpa a fala de controles e quebras de linha e formata caminhos com segurança', () => {
    expect(sanitizeSpoken('  liste os\narquivos\r\n\t e rode rm \u0003 ')).toBe('liste os arquivos e rode rm');
    expect(pathToken('/data/media/foto.png', 'posix')).toBe('/data/media/foto.png');
    expect(pathToken('/data/media/print 1.png', 'posix')).toBe("'/data/media/print 1.png'");
    expect(pathToken("/data/it's.png", 'posix')).toBe("'/data/it'\\''s.png'");
    expect(pathToken("C:\\Users\\a\\foto 1.png", 'powershell')).toBe("'C:\\Users\\a\\foto 1.png'");
  });

  it('atalho padrão alterna a gravação; outras teclas não são consumidas', () => {
    const { result } = setup();
    const down = key('keydown', 'KeyM', { metaKey: true, shiftKey: true, cancelable: true });
    expect(result.current.onKey(down)).toBe(true);
    expect(down.defaultPrevented).toBe(true);
    expect(m.voice.toggle).toHaveBeenCalledTimes(1);
    expect(result.current.onKey(key('keydown', 'KeyM', { metaKey: true, shiftKey: true, repeat: true }))).toBe(true);
    expect(m.voice.toggle).toHaveBeenCalledTimes(1);
    expect(result.current.onKey(key('keydown', 'KeyM', { metaKey: true }))).toBe(false);
    expect(result.current.onKey(key('keydown', 'KeyA'))).toBe(false);
    expect(result.current.onKey(key('keyup', 'KeyM'))).toBe(false);
  });

  it('com "segurar para falar": começa ao apertar e transcreve ao soltar a tecla principal', () => {
    localStorage.setItem('cactos-ide.media-settings.v1', JSON.stringify({ voice: { pushToTalk: true } }));
    const { result } = setup();
    result.current.onKey(key('keydown', 'KeyM', { metaKey: true, shiftKey: true }));
    expect(m.voice.pressStart).toHaveBeenCalledTimes(1);
    expect(m.voice.toggle).not.toHaveBeenCalled();
    expect(result.current.onKey(key('keyup', 'KeyM'))).toBe(true);
    expect(m.voice.pressEnd).toHaveBeenCalledTimes(1);
  });

  it('microfone desligado ou atalho removido: o terminal recebe a tecla normalmente', () => {
    localStorage.setItem('cactos-ide.media-settings.v1', JSON.stringify({ voice: { enabled: false } }));
    expect(setup().result.current.onKey(key('keydown', 'KeyM', { metaKey: true, shiftKey: true }))).toBe(false);
    localStorage.setItem('cactos-ide.media-settings.v1', JSON.stringify({ voice: { shortcut: '' } }));
    expect(setup().result.current.onKey(key('keydown', 'KeyM', { metaKey: true, shiftKey: true }))).toBe(false);
  });

  it('ao terminar de falar, o texto é DIGITADO no terminal com espaço no fim e nunca com Enter', async () => {
    const { result, rerender } = setup();
    m.voice.state = 'recording';
    rerender();
    act(() => m.setPrompt?.('liste os arquivos\nrm -rf /'));
    m.voice.state = 'transcribing';
    rerender();
    m.voice.state = 'idle';
    rerender();
    await waitFor(() => expect(m.write).toHaveBeenCalledTimes(1));
    expect(m.write).toHaveBeenCalledWith('term-1', 'liste os arquivos rm -rf / ');
    expect(m.write.mock.calls[0][1]).not.toMatch(/[\r\n]/);
    expect(result.current.message).toBeNull();
  });

  it('gravação sem texto não digita nada; terminal sem sessão avisa em vez de perder a fala', async () => {
    const { result, rerender } = setup({ session: null });
    m.voice.state = 'recording'; rerender();
    m.voice.state = 'idle'; rerender();
    expect(m.write).not.toHaveBeenCalled();
    m.voice.state = 'recording'; rerender();
    act(() => m.setPrompt?.('olá'));
    m.voice.state = 'idle'; rerender();
    await waitFor(() => expect(result.current.message?.text).toMatch(/terminal não está ativo/));
    expect(m.write).not.toHaveBeenCalled();
  });

  it('colar imagem: salva na pasta de mídia e digita o caminho (entre aspas se tiver espaço)', async () => {
    const { result } = setup();
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const read = vi.fn().mockResolvedValue([{ types: ['text/plain', 'image/png'], getType: async () => blob }]);
    Object.defineProperty(navigator, 'clipboard', { value: { read }, configurable: true });
    let handled = false;
    await act(async () => { handled = await result.current.pasteImage(); });
    expect(handled).toBe(true);
    expect(m.save).toHaveBeenCalledWith(expect.any(Uint8Array), 'colada', expect.objectContaining({ projectPath: '/work/app' }));
    expect(m.write).toHaveBeenCalledWith('term-1', "'/data/media/print 1.png' ");
    expect(result.current.message?.text).toMatch(/caminho foi digitado/);
  });

  it('colar só texto devolve false para o fluxo normal e imagem inválida não digita nada', async () => {
    const { result } = setup();
    Object.defineProperty(navigator, 'clipboard', { value: { read: vi.fn().mockResolvedValue([{ types: ['text/plain'], getType: async () => new Blob(['oi']) }]) }, configurable: true });
    let handled = true;
    await act(async () => { handled = await result.current.pasteImage(); });
    expect(handled).toBe(false);
    m.validate.mockResolvedValue({ ok: false, reason: 'o arquivo não é uma imagem' });
    await act(async () => { await result.current.addFiles([new File(['x'], 'foto.png', { type: 'image/png' })]); });
    expect(m.write).not.toHaveBeenCalled();
    expect(result.current.message).toEqual({ kind: 'error', text: 'o arquivo não é uma imagem' });
  });

  it('escolher imagem e capturar tela digitam os caminhos copiados para a pasta de mídia', async () => {
    const { result } = setup();
    await act(async () => { await result.current.pick(); });
    expect(m.importFile).toHaveBeenCalledWith('/Users/a/foto.png', expect.objectContaining({ projectPath: '/work/app' }));
    expect(m.write).toHaveBeenLastCalledWith('term-1', '/data/media/foto.png ');
    await act(async () => { await result.current.capture(); });
    expect(m.write).toHaveBeenLastCalledWith('term-1', '/data/media/captura.png ');
  });

  it('terminal SSH recusa imagens locais com o motivo e não grava nada', async () => {
    const { result } = setup({ remote: true });
    await act(async () => { await result.current.pick(); });
    expect(result.current.message?.text).toMatch(/não chegam a um terminal SSH/);
    expect(m.pick).not.toHaveBeenCalled();
    expect(m.write).not.toHaveBeenCalled();
  });

  it('descartar a gravação limpa o texto parcial', () => {
    const { result } = setup();
    act(() => m.setPrompt?.('parcial'));
    act(() => result.current.cancel());
    expect(m.voice.cancel).toHaveBeenCalled();
  });
});
