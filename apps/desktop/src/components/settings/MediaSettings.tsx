import { useCallback, useEffect, useRef, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { Camera, Loader2, Mic, Play, RefreshCw, ScanText, Trash2 } from 'lucide-react';
import { listAudioInputs, microphonePermission, microphoneSupported, type AudioInput } from '../../lib/audio-capture';
import {
  agentMediaSupport, captureScreenshot, detectTranscriber, detectTranscriberModel, formatBytes, mediaClear, mediaDelete, mediaTranscribe, mediaUsage, openPrivacySettings, saveMediaBytes,
  type AgentMediaSupport, type MediaFile, type MediaUsage,
} from '../../lib/media';
import { ALL_FORMATS, DEFAULT_MEDIA_SETTINGS, LANGUAGES, MAX_MB, writeMediaSettings, type CaptureMode, type ImageFormat, type MediaSettings, type VoiceEngine } from '../../lib/media-settings';
import { agentDisplayName } from '../../lib/agent-meta';
import { DEFAULT_VOICE_SHORTCUT, formatShortcut, reservedReason, shortcutFromEvent } from '../../lib/shortcut';
import { isTauriRuntime, runtimeErrorMessage } from '../../lib/runtime';
import { bytesToBase64 } from '../../lib/wav';
import { useAudioRecorder } from '../chat/use-audio-recorder';
import { MediaPreviewDialog, useMediaPreview } from '../chat/MediaChip';
import { useMediaSettings } from '../chat/use-media-settings';
import { askConfirm } from '../shared/dialogs';
import { Button } from '../ui/Button';
import { Badge, Switch } from '../ui/Controls';
import { Input, Select } from '../ui/Inputs';

type Permission = Awaited<ReturnType<typeof microphonePermission>>;
const PERMISSION_LABEL: Record<Permission, { text: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  granted: { text: 'Permitido', tone: 'success' },
  denied: { text: 'Negado', tone: 'danger' },
  prompt: { text: 'Será solicitado ao usar', tone: 'warning' },
  unknown: { text: 'O sistema pergunta ao usar', tone: 'neutral' },
};
const FORMAT_LABEL: Record<ImageFormat, string> = { png: 'PNG', jpeg: 'JPEG', gif: 'GIF', webp: 'WebP' };
const IMAGE_NOTE: Record<AgentMediaSupport['image'], string> = { flag: 'Recebe a imagem por flag da CLI', 'prompt-path': 'Lê o arquivo pelo caminho no prompt', 'prompt-at': 'Lê o arquivo por @caminho', none: 'Sem suporte a imagem verificado' };

const wavUrl = (wav: Uint8Array) => `data:audio/wav;base64,${bytesToBase64(wav)}`;

/** Configurações → Voz e Mídia: microfone, transcrição local, anexos e capturas de tela, tudo testável na própria tela. */
export function MediaSettingsPanel() {
  const settings = useMediaSettings();
  const update = useCallback((change: (current: MediaSettings) => MediaSettings) => writeMediaSettings(change(settings)), [settings]);
  const [permission, setPermission] = useState<Permission>('unknown');
  const [devices, setDevices] = useState<AudioInput[]>([]);
  const [support, setSupport] = useState<AgentMediaSupport[]>([]);
  const [usage, setUsage] = useState<MediaUsage | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<MediaFile | null>(null);
  const [testing, setTesting] = useState<'mic' | 'transcribe' | 'capture' | null>(null);
  const [micResult, setMicResult] = useState<{ peak: number; url: string } | null>(null);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [shot, setShot] = useState<MediaFile | null>(null);
  const shotUrl = useMediaPreview(shot);
  const peak = useRef(0);
  const recorder = useAudioRecorder();

  const refreshDevices = useCallback(async () => {
    setPermission(await microphonePermission());
    setDevices(await listAudioInputs().catch(() => []));
  }, []);
  const refreshUsage = useCallback(() => { if (isTauriRuntime) void mediaUsage().then(setUsage).catch(() => undefined); }, []);
  useEffect(() => {
    void refreshDevices();
    refreshUsage();
    void agentMediaSupport().then(setSupport).catch(() => undefined);
  }, [refreshDevices, refreshUsage]);
  useEffect(() => { peak.current = Math.max(peak.current, recorder.level); }, [recorder.level]);

  const fail = (caught: unknown, fallback: string) => setNotice({ ok: false, text: runtimeErrorMessage(caught, fallback) });
  const lastRecordingPath = useRef<string | null>(null);

  /** Pede o acesso uma vez para o sistema liberar os nomes dos dispositivos. */
  const allowAccess = async () => {
    setNotice(null);
    const problem = await recorder.start(settings.voice.deviceId);
    if (problem) setNotice({ ok: false, text: problem });
    else recorder.cancel();
    await refreshDevices();
  };

  const testMic = async () => {
    setNotice(null);
    setMicResult(null);
    setTranscript(null);
    peak.current = 0;
    const problem = await recorder.start(settings.voice.deviceId);
    if (problem) return setNotice({ ok: false, text: problem });
    setTesting('mic');
    window.setTimeout(() => {
      const wav = recorder.stop();
      setTesting(null);
      if (!wav) return setNotice({ ok: false, text: 'Nenhum áudio foi captado. Verifique o dispositivo de entrada.' });
      setMicResult({ peak: Math.round(peak.current * 100), url: wavUrl(wav) });
      void refreshDevices();
    }, 3000);
  };

  const testTranscription = async () => {
    setNotice(null);
    setTranscript(null);
    const { executable, model } = settings.transcriber;
    if (!executable || !model) return setNotice({ ok: false, text: 'Informe o executável e o modelo do motor local antes de testar.' });
    const problem = await recorder.start(settings.voice.deviceId);
    if (problem) return setNotice({ ok: false, text: problem });
    setTesting('transcribe');
    window.setTimeout(async () => {
      const wav = recorder.stop();
      if (!wav) { setTesting(null); return setNotice({ ok: false, text: 'Nenhum áudio foi captado.' }); }
      try {
        const saved = await saveMediaBytes(wav, 'teste-voz', { projectPath: null, settings: { ...settings, attachments: { ...settings.attachments, storage: 'app' } } });
        lastRecordingPath.current = saved.path;
        setTranscript(await mediaTranscribe(saved.path, settings.voice.language, executable, model));
      } catch (caught) {
        fail(caught, 'A transcrição de teste falhou.');
      } finally {
        if (lastRecordingPath.current) void mediaDelete(lastRecordingPath.current).catch(() => undefined);
        lastRecordingPath.current = null;
        setTesting(null);
        refreshUsage();
      }
    }, 4000);
  };

  const detect = async () => {
    const found = await detectTranscriber().catch(() => null);
    const model = await detectTranscriberModel().catch(() => null);
    if (found || model) update((current) => ({ ...current, transcriber: { executable: found ?? current.transcriber.executable, model: model ?? current.transcriber.model } }));
    setNotice({
      ok: Boolean(found),
      text: !found ? 'Nenhum whisper-cli/whisper-cpp encontrado no PATH. Instale o whisper.cpp (brew install whisper-cpp) ou informe o caminho manualmente.'
        : model ? `Motor encontrado: ${found}. Modelo: ${model}` : `Motor encontrado: ${found}, mas nenhum modelo ggml-*.bin foi achado. Baixe um (ex.: ggml-base.bin) e use “Escolher modelo…”.`,
    });
  };

  const pickModel = async () => {
    const chosen = await openDialog({ multiple: false, filters: [{ name: 'Modelo Whisper', extensions: ['bin', 'gguf'] }] });
    if (typeof chosen === 'string') update((current) => ({ ...current, transcriber: { ...current.transcriber, model: chosen } }));
  };

  const testCapture = async () => {
    setNotice(null);
    setShot(null);
    setTesting('capture');
    try {
      const result = await captureScreenshot(settings.screenshots.defaultMode, { projectPath: null, settings: { ...settings, attachments: { ...settings.attachments, storage: 'app' } } });
      if (result.file) setShot(result.file);
      else setNotice({ ok: true, text: result.clipboard ? 'A ferramenta de recorte do sistema foi aberta; a imagem vai para a área de transferência.' : 'Captura cancelada.' });
    } catch (caught) {
      fail(caught, 'A captura de tela falhou.');
    } finally {
      setTesting(null);
      refreshUsage();
    }
  };

  const clearAll = async () => {
    const ok = await askConfirm({ title: 'Apagar todas as mídias do aplicativo?', description: `${usage?.files ?? 0} arquivo(s) (${formatBytes(usage?.bytes ?? 0)}) de capturas, imagens coladas e gravações serão apagados. Mídias guardadas dentro de projetos e arquivos que você exportou não são tocados.`, confirmLabel: 'Apagar tudo', destructive: true });
    if (!ok) return;
    try { const removed = await mediaClear(); setNotice({ ok: true, text: `${removed} arquivo(s) apagado(s).` }); refreshUsage(); } catch (caught) { fail(caught, 'Não foi possível apagar as mídias.'); }
  };

  const toggleFormat = (format: ImageFormat) => update((current) => {
    const has = current.attachments.formats.includes(format);
    const formats = has ? current.attachments.formats.filter((item) => item !== format) : ALL_FORMATS.filter((item) => item === format || current.attachments.formats.includes(item));
    return { ...current, attachments: { ...current.attachments, formats: formats.length ? formats : current.attachments.formats } };
  });

  const busy = recorder.state !== 'idle' || testing !== null;
  const level = Math.round(recorder.level * 100);

  return (
    <div className="ag-center mm-settings">
      <p className="ag-muted mm-intro">Tudo fica no seu computador: áudio e imagens nunca vão para a nuvem pela Cactos, e só chegam a um agente quando você envia a mensagem.</p>
      {notice && <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'ag-muted' : 'cx-form-error'}>{notice.text}</p>}

      <section className="ag-section ed-first" aria-labelledby="mm-mic">
        <h3 id="mm-mic">Microfone</h3>
        <div className="mm-row"><div><strong>Usar o microfone</strong><span className="ag-muted">Desligado, nenhum botão de voz grava ou transcreve.</span></div><Switch checked={settings.voice.enabled} onChange={(enabled) => update((c) => ({ ...c, voice: { ...c.voice, enabled } }))} label="Usar o microfone" /></div>
        <div className="mm-row"><div><strong>Permissão do sistema</strong><span className="ag-muted">O sistema pede a permissão na primeira gravação. Se negou antes, libere nas configurações de privacidade.</span></div>
          <div className="mm-actions"><Badge tone={PERMISSION_LABEL[permission].tone}>{PERMISSION_LABEL[permission].text}</Badge>
            <Button onClick={() => void allowAccess()} disabled={busy || !isTauriRuntime || !microphoneSupported()}>Permitir acesso</Button>
            <Button onClick={() => void openPrivacySettings('microphone').catch((c) => fail(c, 'Não foi possível abrir as configurações.'))} disabled={!isTauriRuntime}>Abrir ajustes do sistema</Button></div></div>
        <div className="mm-row"><label htmlFor="mm-device"><strong>Dispositivo de entrada</strong><span className="ag-muted">Os nomes aparecem depois de permitir o acesso.</span></label>
          <div className="mm-actions"><Select id="mm-device" aria-label="Dispositivo de entrada" value={settings.voice.deviceId} onChange={(event) => update((c) => ({ ...c, voice: { ...c.voice, deviceId: event.target.value } }))}>
            <option value="">Padrão do sistema</option>
            {devices.map((device) => <option key={device.deviceId} value={device.deviceId}>{device.label}</option>)}
            {settings.voice.deviceId && !devices.some((device) => device.deviceId === settings.voice.deviceId) && <option value={settings.voice.deviceId}>Dispositivo salvo (não encontrado)</option>}
          </Select><Button onClick={() => void refreshDevices()} aria-label="Atualizar dispositivos"><RefreshCw size={12} aria-hidden /></Button></div></div>
        <div className="mm-row"><div><strong>Falar segurando o botão</strong><span className="ag-muted">Grava apenas enquanto o botão do microfone estiver pressionado (push-to-talk).</span></div><Switch checked={settings.voice.pushToTalk} onChange={(pushToTalk) => update((c) => ({ ...c, voice: { ...c.voice, pushToTalk } }))} label="Falar segurando o botão" /></div>
        <ShortcutRow value={settings.voice.shortcut} onChange={(shortcut) => update((c) => ({ ...c, voice: { ...c.voice, shortcut } }))} />
        <div className="mm-row"><div><strong>Testar o microfone</strong><span className="ag-muted">Grava 3 segundos, mostra o nível captado e toca de volta. Nada é salvo em disco.</span></div>
          <div className="mm-actions">
            <Button onClick={() => void testMic()} disabled={busy || !isTauriRuntime || !settings.voice.enabled}>{testing === 'mic' ? <Loader2 size={12} className="fr-spin" aria-hidden /> : <Mic size={12} aria-hidden />} Testar microfone</Button></div></div>
        {(testing === 'mic' || testing === 'transcribe') && <div className="mm-meter" role="status" aria-label={`Nível de entrada ${level}%`}><i style={{ width: `${level}%` }} /><span>Gravando… {recorder.seconds}s</span></div>}
        {micResult && (
          <div className="mm-result" role="status">
            <p>Nível máximo captado: <strong>{micResult.peak}%</strong>{micResult.peak < 3 && ' — muito baixo: confira o dispositivo e o volume de entrada.'}</p>
            <audio controls src={micResult.url} aria-label="Reproduzir o teste do microfone" />
          </div>
        )}
      </section>

      <section className="ag-section" aria-labelledby="mm-stt">
        <h3 id="mm-stt">Transcrição de voz</h3>
        <div className="mm-row"><label htmlFor="mm-engine"><strong>Motor</strong><span className="ag-muted">Automático usa o motor local se estiver configurado; senão o ditado do WebView, quando existir.</span></label>
          <Select id="mm-engine" aria-label="Motor de transcrição" value={settings.voice.engine} onChange={(event) => update((c) => ({ ...c, voice: { ...c.voice, engine: event.target.value as VoiceEngine } }))}>
            <option value="auto">Automático</option>
            <option value="local">Local (whisper.cpp, offline)</option>
            <option value="web-speech">Ditado do WebView/sistema</option>
          </Select></div>
        <div className="mm-row"><label htmlFor="mm-lang"><strong>Idioma</strong><span className="ag-muted">Usado na transcrição e no ditado.</span></label>
          <Select id="mm-lang" aria-label="Idioma da transcrição" value={settings.voice.language} onChange={(event) => update((c) => ({ ...c, voice: { ...c.voice, language: event.target.value } }))}>
            {LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.label}</option>)}
          </Select></div>
        <div className="mm-row mm-row--stack"><div><strong>Motor local (whisper.cpp)</strong><span className="ag-muted">Roda no seu computador e não envia áudio à internet. Precisa do executável <code>whisper-cli</code> e de um modelo <code>.bin</code>/<code>.gguf</code>. O áudio é convertido para WAV 16 kHz antes.</span></div>
          <label className="ag-field">Executável<Input aria-label="Executável do motor local" value={settings.transcriber.executable} placeholder="whisper-cli" spellCheck={false} onChange={(event) => update((c) => ({ ...c, transcriber: { ...c.transcriber, executable: event.target.value } }))} /></label>
          <label className="ag-field">Modelo<Input aria-label="Modelo do motor local" value={settings.transcriber.model} placeholder="/caminho/ggml-base.bin" spellCheck={false} onChange={(event) => update((c) => ({ ...c, transcriber: { ...c.transcriber, model: event.target.value } }))} /></label>
          <div className="mm-actions">
            <Button onClick={() => void detect()} disabled={!isTauriRuntime}><ScanText size={12} aria-hidden /> Detectar motor</Button>
            <Button onClick={() => void pickModel()} disabled={!isTauriRuntime}>Escolher modelo…</Button>
            <Button onClick={() => void testTranscription()} disabled={busy || !isTauriRuntime || !settings.voice.enabled}>{testing === 'transcribe' ? <Loader2 size={12} className="fr-spin" aria-hidden /> : <Play size={12} aria-hidden />} Testar transcrição (4 s)</Button>
          </div>
          {transcript !== null && <p className="mm-result" role="status">Transcrição: “{transcript}”</p>}
        </div>
        <div className="mm-row"><div><strong>Enviar automaticamente após transcrever</strong><span className="ag-muted">Desligado (recomendado): o texto aparece na caixa de mensagem para você revisar antes de enviar.</span></div><Switch checked={settings.voice.autoSend} onChange={(autoSend) => update((c) => ({ ...c, voice: { ...c.voice, autoSend } }))} label="Enviar automaticamente após transcrever" /></div>
        <div className="mm-row"><div><strong>Manter as gravações</strong><span className="ag-muted">Por padrão o arquivo de áudio é apagado assim que a transcrição termina.</span></div><Switch checked={settings.voice.keepRecordings} onChange={(keepRecordings) => update((c) => ({ ...c, voice: { ...c.voice, keepRecordings } }))} label="Manter as gravações" /></div>
        <p className="ag-muted">Os agentes de código aceitam texto (e, alguns, imagens), não áudio: a mensagem de voz sempre vira texto antes de ir ao agente.</p>
      </section>

      <section className="ag-section" aria-labelledby="mm-attach">
        <h3 id="mm-attach">Anexos de imagem</h3>
        <div className="mm-row"><label htmlFor="mm-storage"><strong>Onde guardar</strong><span className="ag-muted">Na pasta do aplicativo (padrão) ou em <code>.cactos/media</code> dentro do projeto — alguns agentes só leem arquivos do projeto.</span></label>
          <Select id="mm-storage" aria-label="Local de armazenamento dos anexos" value={settings.attachments.storage} onChange={(event) => update((c) => ({ ...c, attachments: { ...c.attachments, storage: event.target.value as 'app' | 'project' } }))}>
            <option value="app">Pasta do aplicativo</option>
            <option value="project">Pasta do projeto (.cactos/media)</option>
          </Select></div>
        <div className="mm-row"><label htmlFor="mm-max"><strong>Tamanho máximo por imagem</strong><span className="ag-muted">De 1 a {MAX_MB} MB.</span></label>
          <Input id="mm-max" aria-label="Tamanho máximo por imagem (MB)" type="number" min={1} max={MAX_MB} value={settings.attachments.maxMb} onChange={(event) => update((c) => ({ ...c, attachments: { ...c.attachments, maxMb: Number(event.target.value) || DEFAULT_MEDIA_SETTINGS.attachments.maxMb } }))} /></div>
        <div className="mm-row"><div><strong>Formatos aceitos</strong><span className="ag-muted">O formato é conferido pelo conteúdo do arquivo, não pela extensão.</span></div>
          <div className="mm-actions" role="group" aria-label="Formatos aceitos">{ALL_FORMATS.map((format) => <label key={format} className="mm-check"><input type="checkbox" checked={settings.attachments.formats.includes(format)} onChange={() => toggleFormat(format)} /> {FORMAT_LABEL[format]}</label>)}</div></div>
        <div className="mm-row"><div><strong>Armazenamento usado</strong><span className="ag-muted">{usage ? <>{usage.files} arquivo(s) · {formatBytes(usage.bytes)} em <code>{usage.path}</code></> : 'Disponível na janela desktop.'}</span></div>
          <Button onClick={() => void clearAll()} disabled={!usage || usage.files === 0}><Trash2 size={12} aria-hidden /> Apagar mídias do aplicativo…</Button></div>
        <h4 className="mm-sub">Quais agentes recebem imagens</h4>
        <ul className="ag-list" aria-label="Suporte a imagens por agente">
          {support.map((item) => (
            <li key={item.agentId} className="ag-row"><div className="ag-row-main"><div className="ag-row-copy"><strong>{agentDisplayName(item.agentId)} <Badge tone={item.image === 'none' ? 'neutral' : 'success'}>{item.image === 'none' ? 'Não' : 'Sim'}</Badge></strong><span className="ag-muted">{IMAGE_NOTE[item.image]} — {item.note}</span></div></div></li>
          ))}
          {support.length === 0 && <li className="ag-muted">Disponível na janela desktop.</li>}
        </ul>
      </section>

      <section className="ag-section" aria-labelledby="mm-shot">
        <h3 id="mm-shot">Capturas de tela</h3>
        <div className="mm-row"><label htmlFor="mm-shot-mode"><strong>Modo padrão</strong><span className="ag-muted">Usado pelo atalho de captura do Canvas.</span></label>
          <Select id="mm-shot-mode" aria-label="Modo padrão de captura" value={settings.screenshots.defaultMode} onChange={(event) => update((c) => ({ ...c, screenshots: { defaultMode: event.target.value as CaptureMode } }))}>
            <option value="region">Selecionar região</option>
            <option value="window">Janela</option>
            <option value="screen">Tela inteira</option>
          </Select></div>
        <div className="mm-row"><div><strong>Permissão de gravação de tela</strong><span className="ag-muted">No macOS é preciso liberar a Cactos IDE em Privacidade → Gravação de tela; no Windows a região usa a ferramenta de recorte do sistema (cole com Ctrl+V); no Linux é necessário grim, gnome-screenshot, spectacle, scrot ou ImageMagick.</span></div>
          <div className="mm-actions"><Button onClick={() => void openPrivacySettings('screen').catch((c) => fail(c, 'Não foi possível abrir as configurações.'))} disabled={!isTauriRuntime}>Abrir ajustes do sistema</Button>
            <Button onClick={() => void testCapture()} disabled={busy || !isTauriRuntime}>{testing === 'capture' ? <Loader2 size={12} className="fr-spin" aria-hidden /> : <Camera size={12} aria-hidden />} Testar captura</Button></div></div>
        {shot && (
          <div className="mm-result" role="status">
            {shotUrl ? <img className="mm-shot" src={shotUrl} alt="Captura de teste" /> : <p className="ag-muted">Gerando prévia…</p>}
            <div className="mm-actions"><Button onClick={() => setPreview(shot)}>Abrir e salvar como…</Button><Button onClick={() => { void mediaDelete(shot.path).catch(() => undefined); setShot(null); refreshUsage(); }}>Descartar</Button></div>
          </div>
        )}
      </section>

      <section className="ag-section" aria-labelledby="mm-priv">
        <h3 id="mm-priv">Privacidade</h3>
        <ul className="mm-privacy">
          <li>Áudio, capturas e imagens ficam em disco com permissão restrita ao seu usuário e nunca entram em telemetria.</li>
          <li>O reconhecimento de voz do WebView pode usar o serviço do sistema operacional; o motor local não usa rede.</li>
          <li>Uma imagem só sai do computador quando você a envia a um agente, e esse agente decide o que fazer com ela.</li>
          <li>Ações sensíveis nunca são executadas por comando de voz: a fala vira texto para você revisar.</li>
        </ul>
      </section>
      <MediaPreviewDialog file={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

/** Atalho para falar: clique, pressione as teclas desejadas. Vale no chat e no terminal (inclusive nos agentes CLI). */
function ShortcutRow({ value, onChange }: { value: string; onChange: (shortcut: string) => void }) {
  const [capturing, setCapturing] = useState(false);
  const [problem, setProblem] = useState('');
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // Escuta na janela (fase de captura): no macOS clicar num botão não lhe dá o foco do teclado, e atalhos da IDE não podem roubar as teclas.
  useEffect(() => {
    if (!capturing) return;
    const listener = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') { setCapturing(false); setProblem(''); return; }
      const next = shortcutFromEvent(event);
      if (!next) { if (!['Shift', 'Meta', 'Control', 'Alt'].includes(event.key)) setProblem('Use ao menos uma tecla modificadora (⌘/Ctrl, Alt) com uma letra, número ou tecla F.'); return; }
      const reserved = reservedReason(next);
      if (reserved) { setProblem(`Este atalho já serve para ${reserved}. Escolha outro.`); return; }
      onChangeRef.current(next);
      setCapturing(false);
      setProblem('');
    };
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, [capturing]);
  return (
    <div className="mm-row">
      <div><strong>Atalho para falar</strong><span className="ag-muted">Funciona no chat e no terminal (inclusive dentro de agentes CLI como Claude Code e Codex). Com “Falar segurando o botão”, grava enquanto você segura as teclas; senão, aperta para começar e de novo para transcrever.</span>{problem && <span role="alert" className="cx-form-error">{problem}</span>}</div>
      <div className="mm-actions">
        <button type="button" className="cx-button mm-shortcut" aria-label="Atalho para falar" data-capturing={capturing || undefined} onClick={() => { setCapturing((current) => !current); setProblem(''); }}>
          {capturing ? 'Pressione as teclas… (Esc cancela)' : value ? <kbd>{formatShortcut(value)}</kbd> : 'Sem atalho'}
        </button>
        <Button onClick={() => { onChange(DEFAULT_VOICE_SHORTCUT); setProblem(''); }} disabled={value === DEFAULT_VOICE_SHORTCUT}>Restaurar padrão</Button>
        <Button onClick={() => { onChange(''); setProblem(''); }} disabled={!value}>Remover</Button>
      </div>
    </div>
  );
}
