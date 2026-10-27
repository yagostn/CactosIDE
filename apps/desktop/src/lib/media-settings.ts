import { readJson, writeJson } from './safe-storage';
import { DEFAULT_VOICE_SHORTCUT, parseShortcut } from './shortcut';

export const MEDIA_SETTINGS_KEY = 'cactos-ide.media-settings.v1';

export type VoiceEngine = 'auto' | 'web-speech' | 'local';
export type CaptureMode = 'region' | 'window' | 'screen';
export type ImageFormat = 'png' | 'jpeg' | 'gif' | 'webp';

export type MediaSettings = {
  voice: {
    /** Desliga todo o uso do microfone na IDE. */
    enabled: boolean;
    engine: VoiceEngine;
    /** Idioma da transcrição (BCP 47). */
    language: string;
    /** "" = dispositivo padrão do sistema. */
    deviceId: string;
    /** Enviar a mensagem logo após transcrever (padrão: não — o texto é revisado antes). */
    autoSend: boolean;
    /** Manter o arquivo WAV depois de transcrever. */
    keepRecordings: boolean;
    /** Gravar apenas enquanto o botão do microfone estiver pressionado. */
    pushToTalk: boolean;
    /** Atalho para gravar/parar (ou segurar, com push-to-talk) no chat e no terminal. "" = sem atalho. */
    shortcut: string;
  };
  /** Motor local de transcrição (whisper.cpp): executável e modelo. Nada é enviado à rede. */
  transcriber: { executable: string; model: string };
  attachments: {
    /** "app" = pasta de dados da Cactos; "project" = `<projeto>/.cactos/media` (alguns agentes só leem dentro do projeto). */
    storage: 'app' | 'project';
    maxMb: number;
    formats: ImageFormat[];
  };
  screenshots: { defaultMode: CaptureMode };
};

export const ALL_FORMATS: ImageFormat[] = ['png', 'jpeg', 'gif', 'webp'];
export const LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'pt-PT', label: 'Português (Portugal)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-ES', label: 'Español' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'ja-JP', label: '日本語' },
  { code: 'zh-CN', label: '中文 (简体)' },
];
export const MAX_MB = 50;

export const DEFAULT_MEDIA_SETTINGS: MediaSettings = {
  voice: { enabled: true, engine: 'auto', language: 'pt-BR', deviceId: '', autoSend: false, keepRecordings: false, pushToTalk: false, shortcut: DEFAULT_VOICE_SHORTCUT },
  transcriber: { executable: '', model: '' },
  attachments: { storage: 'app', maxMb: 10, formats: ALL_FORMATS },
  screenshots: { defaultMode: 'region' },
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
const text = (value: unknown, fallback: string, max = 512) => (typeof value === 'string' && value.length <= max && !/[\0\r\n]/.test(value) ? value : fallback);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback);

/** Normaliza qualquer valor salvo (inclusive de versões antigas ou corrompido) em configurações válidas. */
export function normalizeMediaSettings(raw: unknown): MediaSettings {
  const d = DEFAULT_MEDIA_SETTINGS;
  const root = isObject(raw) ? raw : {};
  const voice = isObject(root.voice) ? root.voice : {};
  const transcriber = isObject(root.transcriber) ? root.transcriber : {};
  const attachments = isObject(root.attachments) ? root.attachments : {};
  const screenshots = isObject(root.screenshots) ? root.screenshots : {};
  const formats = Array.isArray(attachments.formats) ? ALL_FORMATS.filter((format) => (attachments.formats as unknown[]).includes(format)) : d.attachments.formats;
  const maxMb = typeof attachments.maxMb === 'number' && Number.isFinite(attachments.maxMb) ? Math.min(MAX_MB, Math.max(1, Math.round(attachments.maxMb))) : d.attachments.maxMb;
  const language = text(voice.language, d.voice.language, 16);
  return {
    voice: {
      enabled: bool(voice.enabled, d.voice.enabled),
      engine: oneOf(voice.engine, ['auto', 'web-speech', 'local'] as const, d.voice.engine),
      language: /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language) ? language : d.voice.language,
      deviceId: text(voice.deviceId, '', 256),
      autoSend: bool(voice.autoSend, d.voice.autoSend),
      keepRecordings: bool(voice.keepRecordings, d.voice.keepRecordings),
      pushToTalk: bool(voice.pushToTalk, d.voice.pushToTalk),
      shortcut: voice.shortcut === '' ? '' : typeof voice.shortcut === 'string' && parseShortcut(voice.shortcut) ? voice.shortcut : d.voice.shortcut,
    },
    transcriber: { executable: text(transcriber.executable, ''), model: text(transcriber.model, '') },
    attachments: { storage: oneOf(attachments.storage, ['app', 'project'] as const, d.attachments.storage), maxMb, formats: formats.length ? formats : d.attachments.formats },
    screenshots: { defaultMode: oneOf(screenshots.defaultMode, ['region', 'window', 'screen'] as const, d.screenshots.defaultMode) },
  };
}

export function readMediaSettings(): MediaSettings {
  return normalizeMediaSettings(readJson<unknown>(MEDIA_SETTINGS_KEY, null));
}

const listeners = new Set<() => void>();
export function writeMediaSettings(settings: MediaSettings): void {
  writeJson(MEDIA_SETTINGS_KEY, normalizeMediaSettings(settings));
  snapshot = null;
  listeners.forEach((listener) => listener());
}

/** Instância estável enquanto nada mudar (exigência do useSyncExternalStore). */
let snapshot: { raw: string | null; value: MediaSettings } | null = null;
export function getMediaSettingsSnapshot(): MediaSettings {
  let raw: string | null = null;
  try { raw = localStorage.getItem(MEDIA_SETTINGS_KEY); } catch { raw = null; }
  if (!snapshot || snapshot.raw !== raw) snapshot = { raw, value: readMediaSettings() };
  return snapshot.value;
}
export function subscribeMediaSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const mimeOfFormat = (format: ImageFormat) => `image/${format}`;
export const allowsMime = (settings: MediaSettings, mime: string) => settings.attachments.formats.some((format) => mimeOfFormat(format) === mime);
