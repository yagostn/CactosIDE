import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_FORMATS, DEFAULT_MEDIA_SETTINGS, MEDIA_SETTINGS_KEY, allowsMime, getMediaSettingsSnapshot, normalizeMediaSettings, readMediaSettings, subscribeMediaSettings, writeMediaSettings } from './media-settings';

describe('configurações de Voz e Mídia', () => {
  beforeEach(() => localStorage.clear());

  it('sem nada salvo (ou lixo) usa os padrões seguros: microfone ligado, sem envio automático, anexos no app', () => {
    expect(readMediaSettings()).toEqual(DEFAULT_MEDIA_SETTINGS);
    for (const garbage of [null, 'texto', 42, [], { voice: 'x' }, { attachments: [] }]) expect(normalizeMediaSettings(garbage)).toEqual(DEFAULT_MEDIA_SETTINGS);
    expect(DEFAULT_MEDIA_SETTINGS.voice.autoSend).toBe(false);
    expect(DEFAULT_MEDIA_SETTINGS.voice.keepRecordings).toBe(false);
    expect(DEFAULT_MEDIA_SETTINGS.attachments.storage).toBe('app');
    localStorage.setItem(MEDIA_SETTINGS_KEY, '{quebrado');
    expect(readMediaSettings()).toEqual(DEFAULT_MEDIA_SETTINGS);
  });

  it('valida cada campo: enums, idioma, limite de tamanho, formatos e textos com quebra de linha', () => {
    const value = normalizeMediaSettings({
      voice: { enabled: 'sim', engine: 'nuvem', language: 'x; rm', deviceId: 'abc\ndef', autoSend: true, pushToTalk: 1 },
      transcriber: { executable: 'a'.repeat(600), model: '/m/ggml.bin' },
      attachments: { storage: 'nuvem', maxMb: 9999, formats: ['png', 'exe', 'webp'] },
      screenshots: { defaultMode: 'tudo' },
    });
    expect(value.voice).toMatchObject({ enabled: true, engine: 'auto', language: 'pt-BR', deviceId: '', autoSend: true, pushToTalk: false });
    expect(value.transcriber).toEqual({ executable: '', model: '/m/ggml.bin' });
    expect(value.attachments).toEqual({ storage: 'app', maxMb: 50, formats: ['png', 'webp'] });
    expect(value.screenshots.defaultMode).toBe('region');
    expect(normalizeMediaSettings({ attachments: { maxMb: 0 } }).attachments.maxMb).toBe(1);
    expect(normalizeMediaSettings({ attachments: { maxMb: 'dez' } }).attachments.maxMb).toBe(10);
    expect(normalizeMediaSettings({ attachments: { formats: [] } }).attachments.formats).toEqual(ALL_FORMATS);
    expect(normalizeMediaSettings({ voice: { language: 'en-US' } }).voice.language).toBe('en-US');
  });

  it('grava normalizado, notifica quem assina e o snapshot só muda quando algo muda', () => {
    const listener = vi.fn();
    const stop = subscribeMediaSettings(listener);
    const first = getMediaSettingsSnapshot();
    expect(getMediaSettingsSnapshot()).toBe(first);
    writeMediaSettings({ ...first, voice: { ...first.voice, language: 'en-US' } });
    expect(listener).toHaveBeenCalledTimes(1);
    const second = getMediaSettingsSnapshot();
    expect(second).not.toBe(first);
    expect(second.voice.language).toBe('en-US');
    expect(getMediaSettingsSnapshot()).toBe(second);
    expect(JSON.parse(localStorage.getItem(MEDIA_SETTINGS_KEY) as string).voice.language).toBe('en-US');
    stop();
    writeMediaSettings(first);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('formatos desativados barram o MIME correspondente', () => {
    const settings = normalizeMediaSettings({ attachments: { formats: ['png'] } });
    expect(allowsMime(settings, 'image/png')).toBe(true);
    expect(allowsMime(settings, 'image/jpeg')).toBe(false);
    expect(allowsMime(settings, 'image/svg+xml')).toBe(false);
  });
});
