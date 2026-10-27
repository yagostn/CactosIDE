import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MEDIA_SETTINGS_KEY, readMediaSettings } from '../../lib/media-settings';
import { DialogHost } from '../shared/dialogs';
import { TooltipProvider } from '../shared/Tooltip';

const mocks = vi.hoisted(() => ({
  recorder: { state: 'idle' as 'idle' | 'starting' | 'recording', level: 0, seconds: 0, start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
  devices: vi.fn(), permission: vi.fn(), detect: vi.fn(), usage: vi.fn(), clear: vi.fn(), transcribe: vi.fn(), save: vi.fn(), del: vi.fn(), privacy: vi.fn(), capture: vi.fn(), support: vi.fn(), preview: vi.fn(), openDialog: vi.fn(),
}));
vi.mock('../chat/use-audio-recorder', () => ({ useAudioRecorder: () => mocks.recorder }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: mocks.openDialog, save: vi.fn() }));
vi.mock('../../lib/runtime', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/runtime')>()), isTauriRuntime: true }));
vi.mock('../../lib/audio-capture', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/audio-capture')>()), listAudioInputs: mocks.devices, microphonePermission: mocks.permission, microphoneSupported: () => true }));
vi.mock('../../lib/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/media')>()),
  detectTranscriber: mocks.detect, mediaUsage: mocks.usage, mediaClear: mocks.clear, mediaTranscribe: mocks.transcribe, saveMediaBytes: mocks.save, mediaDelete: mocks.del,
  openPrivacySettings: mocks.privacy, captureScreenshot: mocks.capture, agentMediaSupport: mocks.support, mediaPreview: mocks.preview,
}));

import { MediaSettingsPanel } from './MediaSettings';

const setup = () => render(<TooltipProvider><DialogHost /><MediaSettingsPanel /></TooltipProvider>);
const stored = () => readMediaSettings();
import { isMac } from '../../lib/platform';
const mod = isMac ? { metaKey: true } : { ctrlKey: true };
const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);

describe('Configurações → Voz e Mídia', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.assign(mocks.recorder, { state: 'idle', level: 0, seconds: 0 });
    mocks.recorder.start.mockReset().mockResolvedValue(null);
    mocks.recorder.stop.mockReset().mockReturnValue(wav);
    mocks.recorder.cancel.mockReset();
    mocks.devices.mockReset().mockResolvedValue([{ deviceId: 'mic-a', label: 'MacBook Pro Microphone' }, { deviceId: 'mic-b', label: 'USB Podcast' }]);
    mocks.permission.mockReset().mockResolvedValue('granted');
    mocks.detect.mockReset().mockResolvedValue('/opt/homebrew/bin/whisper-cli');
    mocks.usage.mockReset().mockResolvedValue({ files: 3, bytes: 2_500_000, path: '/data/media' });
    mocks.clear.mockReset().mockResolvedValue(3);
    mocks.transcribe.mockReset().mockResolvedValue('olá mundo');
    mocks.save.mockReset().mockResolvedValue({ path: '/data/media/teste-voz.wav', name: 'teste-voz.wav', mime: 'audio/wav', kind: 'audio', size: 8 });
    mocks.del.mockReset().mockResolvedValue(true);
    mocks.privacy.mockReset().mockResolvedValue(undefined);
    mocks.capture.mockReset().mockResolvedValue({ file: { path: '/data/media/captura.png', name: 'captura.png', mime: 'image/png', kind: 'image', size: 99 }, clipboard: false });
    mocks.support.mockReset().mockResolvedValue([{ agentId: 'codex', image: 'flag', note: 'codex exec --image <arquivo>' }, { agentId: 'claude', image: 'prompt-path', note: 'lê o arquivo' }, { agentId: 'grok', image: 'none', note: 'sem mecanismo' }]);
    mocks.preview.mockReset().mockResolvedValue('data:image/png;base64,AAAA');
    mocks.openDialog.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('mostra as cinco seções, a permissão do microfone e os dispositivos reais', async () => {
    setup();
    for (const title of ['Microfone', 'Transcrição de voz', 'Anexos de imagem', 'Capturas de tela', 'Privacidade']) expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(await screen.findByText('Permitido')).toBeInTheDocument();
    const device = screen.getByLabelText('Dispositivo de entrada');
    expect(within(device).getAllByRole('option').map((option) => option.textContent)).toEqual(['Padrão do sistema', 'MacBook Pro Microphone', 'USB Podcast']);
  });

  it('escolher dispositivo, idioma, motor e interruptores grava as preferências (e sobrevive a recarregar)', async () => {
    setup();
    await screen.findByText('Permitido');
    fireEvent.change(screen.getByLabelText('Dispositivo de entrada'), { target: { value: 'mic-b' } });
    fireEvent.change(screen.getByLabelText('Idioma da transcrição'), { target: { value: 'en-US' } });
    fireEvent.change(screen.getByLabelText('Motor de transcrição'), { target: { value: 'local' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Falar segurando o botão' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Manter as gravações' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Enviar automaticamente após transcrever' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Usar o microfone' }));
    expect(stored().voice).toEqual({ enabled: false, engine: 'local', language: 'en-US', deviceId: 'mic-b', autoSend: true, keepRecordings: true, pushToTalk: true, shortcut: 'Mod+Shift+M' });
    expect(JSON.parse(localStorage.getItem(MEDIA_SETTINGS_KEY) as string).voice.deviceId).toBe('mic-b');
    expect(screen.getByRole('button', { name: /Testar microfone/ })).toBeDisabled(); // microfone desligado
  });

  it('padrões seguros: sem envio automático e sem guardar gravações', async () => {
    setup();
    await screen.findByText('Permitido');
    expect(screen.getByRole('switch', { name: 'Enviar automaticamente após transcrever' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Manter as gravações' })).toHaveAttribute('aria-checked', 'false');
  });

  it('testar o microfone grava 3 s no dispositivo escolhido, mostra o nível e a reprodução — sem salvar nada em disco', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setup();
    await screen.findByText('Permitido');
    fireEvent.change(screen.getByLabelText('Dispositivo de entrada'), { target: { value: 'mic-a' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Testar microfone/ })); });
    expect(mocks.recorder.start).toHaveBeenCalledWith('mic-a');
    expect(screen.getByRole('status', { name: /Nível de entrada/ })).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(mocks.recorder.stop).toHaveBeenCalled();
    expect(await screen.findByText(/Nível máximo captado/)).toBeInTheDocument();
    expect(screen.getByLabelText('Reproduzir o teste do microfone')).toHaveAttribute('src', expect.stringMatching(/^data:audio\/wav;base64,/));
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('falha ao abrir o microfone (permissão) aparece como erro e nada é gravado', async () => {
    mocks.recorder.start.mockResolvedValue('O acesso ao microfone foi negado. Libere a permissão do microfone…');
    setup();
    await screen.findByText('Permitido');
    fireEvent.click(screen.getByRole('button', { name: /Testar microfone/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/acesso ao microfone foi negado/);
  });

  it('permissão negada mostra o estado e os atalhos abrem os ajustes do sistema certos', async () => {
    mocks.permission.mockResolvedValue('denied');
    setup();
    expect(await screen.findByText('Negado')).toBeInTheDocument();
    const [micSettings, screenSettings] = screen.getAllByRole('button', { name: 'Abrir ajustes do sistema' });
    fireEvent.click(micSettings);
    fireEvent.click(screenSettings);
    await waitFor(() => expect(mocks.privacy).toHaveBeenCalledWith('screen'));
    expect(mocks.privacy).toHaveBeenCalledWith('microphone');
  });

  it('motor local: detectar preenche o executável; escolher modelo grava o caminho; sem detecção explica', async () => {
    mocks.openDialog.mockResolvedValue('/Users/a/models/ggml-base.bin');
    setup();
    await screen.findByText('Permitido');
    fireEvent.click(screen.getByRole('button', { name: /Detectar motor/ }));
    await waitFor(() => expect(stored().transcriber.executable).toBe('/opt/homebrew/bin/whisper-cli'));
    expect(screen.getByLabelText('Executável do motor local')).toHaveValue('/opt/homebrew/bin/whisper-cli');
    fireEvent.click(screen.getByRole('button', { name: 'Escolher modelo…' }));
    await waitFor(() => expect(stored().transcriber.model).toBe('/Users/a/models/ggml-base.bin'));
    expect(mocks.openDialog).toHaveBeenCalledWith(expect.objectContaining({ filters: [expect.objectContaining({ extensions: ['bin', 'gguf'] })] }));
    mocks.detect.mockResolvedValue(null);
    fireEvent.click(screen.getByRole('button', { name: /Detectar motor/ }));
    expect(await screen.findByText(/Nenhum whisper-cli\/whisper-cpp encontrado/)).toBeInTheDocument();
  });

  it('testar a transcrição exige motor e modelo; com eles grava 4 s, transcreve de verdade e apaga o áudio de teste', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setup();
    await screen.findByText('Permitido');
    fireEvent.click(screen.getByRole('button', { name: /Testar transcrição/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Informe o executável e o modelo/);
    expect(mocks.recorder.start).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Executável do motor local'), { target: { value: 'whisper-cli' } });
    fireEvent.change(screen.getByLabelText('Modelo do motor local'), { target: { value: '/m/ggml-base.bin' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Testar transcrição/ })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
    await waitFor(() => expect(mocks.transcribe).toHaveBeenCalledWith('/data/media/teste-voz.wav', 'pt-BR', 'whisper-cli', '/m/ggml-base.bin'));
    expect(await screen.findByText(/Transcrição: “olá mundo”/)).toBeInTheDocument();
    expect(mocks.save.mock.calls[0][2].settings.attachments.storage).toBe('app'); // áudio de teste nunca vai para a pasta do projeto
    expect(mocks.del).toHaveBeenCalledWith('/data/media/teste-voz.wav');
  });

  it('anexos: local, tamanho e formatos persistem; não é possível desmarcar todos os formatos', async () => {
    setup();
    await screen.findByText('Permitido');
    fireEvent.change(screen.getByLabelText('Local de armazenamento dos anexos'), { target: { value: 'project' } });
    fireEvent.change(screen.getByLabelText('Tamanho máximo por imagem (MB)'), { target: { value: '25' } });
    const group = within(screen.getByRole('group', { name: 'Formatos aceitos' }));
    for (const name of [/PNG/, /JPEG/, /GIF/]) fireEvent.click(group.getByRole('checkbox', { name }));
    expect(stored().attachments).toEqual({ storage: 'project', maxMb: 25, formats: ['webp'] });
    fireEvent.click(group.getByRole('checkbox', { name: /WebP/ })); // última: ignorado
    expect(stored().attachments.formats).toEqual(['webp']);
    fireEvent.click(group.getByRole('checkbox', { name: /PNG/ }));
    expect(stored().attachments.formats).toEqual(['png', 'webp']);
  });

  it('mostra o uso de armazenamento e só apaga tudo depois da confirmação destrutiva', async () => {
    setup();
    expect(await screen.findByText(/3 arquivo\(s\) · 2\.4 MB/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Apagar mídias do aplicativo/ }));
    expect(mocks.clear).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Mídias guardadas dentro de projetos e arquivos que você exportou não são tocados/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apagar tudo' }));
    await waitFor(() => expect(mocks.clear).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/3 arquivo\(s\) apagado\(s\)/)).toBeInTheDocument();
  });

  it('lista quais agentes recebem imagens e como', async () => {
    setup();
    const list = within(await screen.findByRole('list', { name: 'Suporte a imagens por agente' }));
    const row = (name: string) => list.getByText(new RegExp(`^${name}`), { selector: 'strong' }).closest('li') as HTMLElement;
    expect(within(row('Codex')).getByText('Sim')).toBeInTheDocument();
    expect(within(row('Codex')).getByText(/Recebe a imagem por flag da CLI/)).toBeInTheDocument();
    expect(within(row('Grok')).getByText('Não')).toBeInTheDocument();
  });

  it('testar captura usa o modo padrão; mostra a prévia e permite descartar (apaga o arquivo)', async () => {
    setup();
    await screen.findByText('Permitido');
    fireEvent.change(screen.getByLabelText('Modo padrão de captura'), { target: { value: 'window' } });
    fireEvent.click(screen.getByRole('button', { name: /Testar captura/ }));
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledWith('window', expect.objectContaining({ projectPath: null })));
    expect(await screen.findByRole('img', { name: 'Captura de teste' })).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(mocks.del).toHaveBeenCalledWith('/data/media/captura.png');
    expect(screen.queryByRole('img', { name: 'Captura de teste' })).not.toBeInTheDocument();
    expect(stored().screenshots.defaultMode).toBe('window');
  });

  it('captura cancelada e captura que abre a ferramenta do sistema têm mensagens próprias; falha mostra o motivo', async () => {
    setup();
    await screen.findByText('Permitido');
    mocks.capture.mockResolvedValueOnce({ file: null, clipboard: false });
    fireEvent.click(screen.getByRole('button', { name: /Testar captura/ }));
    expect(await screen.findByText('Captura cancelada.')).toBeInTheDocument();
    mocks.capture.mockResolvedValueOnce({ file: null, clipboard: true });
    fireEvent.click(screen.getByRole('button', { name: /Testar captura/ }));
    expect(await screen.findByText(/ferramenta de recorte do sistema foi aberta/)).toBeInTheDocument();
    mocks.capture.mockRejectedValueOnce(new Error('a captura falhou: permissão de gravação de tela negada'));
    fireEvent.click(screen.getByRole('button', { name: /Testar captura/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/permissão de gravação de tela negada/);
  });

  it('atalho para falar: captura as teclas, recusa reservados e permite restaurar ou remover', async () => {
    setup();
    const button = await screen.findByRole('button', { name: 'Atalho para falar' });
    expect(button).toHaveTextContent(/M/);
    fireEvent.click(button);
    expect(button).toHaveTextContent('Pressione as teclas…');
    expect(await screen.findByRole('button', { name: 'Atalho para falar' })).toBe(button);
    fireEvent.keyDown(window, { code: 'ShiftLeft', key: 'Shift', shiftKey: true });
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    expect(await screen.findByRole('alert')).toHaveTextContent(/ao menos uma tecla modificadora/);
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v', ...mod });
    expect(screen.getByRole('alert')).toHaveTextContent(/colar/);
    expect(stored().voice.shortcut).toBe('Mod+Shift+M');
    fireEvent.keyDown(window, { code: 'KeyJ', key: 'j', ...mod, altKey: true });
    await waitFor(() => expect(stored().voice.shortcut).toMatch(/Alt\+J$/));
    fireEvent.click(screen.getByRole('button', { name: 'Remover' }));
    await waitFor(() => expect(stored().voice.shortcut).toBe(''));
    expect(screen.getByRole('button', { name: 'Atalho para falar' })).toHaveTextContent('Sem atalho');
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar padrão' }));
    await waitFor(() => expect(stored().voice.shortcut).toBe('Mod+Shift+M'));
  });

  it('Esc cancela a captura sem mudar o atalho; valor salvo inválido volta ao padrão', async () => {
    localStorage.setItem('cactos-ide.media-settings.v1', JSON.stringify({ voice: { shortcut: 'lixo' } }));
    expect(stored().voice.shortcut).toBe('Mod+Shift+M');
    setup();
    const button = await screen.findByRole('button', { name: 'Atalho para falar' });
    fireEvent.click(button);
    fireEvent.keyDown(window, { code: 'Escape', key: 'Escape' });
    expect(button).not.toHaveTextContent('Pressione');
    expect(stored().voice.shortcut).toBe('Mod+Shift+M');
  });
});
