import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { isTauriRuntime } from './runtime';
import { allowsMime, type CaptureMode, type MediaSettings } from './media-settings';
import { bytesToBase64 } from './wav';

export type MediaFile = { path: string; name: string; mime: string; kind: 'image' | 'audio'; size: number };
export type CaptureResult = { file: MediaFile | null; clipboard: boolean };
export type AgentMediaSupport = { agentId: string; image: 'flag' | 'prompt-path' | 'prompt-at' | 'none'; note: string };
export type MediaUsage = { files: number; bytes: number; path: string };

const unavailable = () => new Error('Mídia exige a janela desktop do Cactos IDE.');
const call = <T>(command: string, args?: Record<string, unknown>): Promise<T> => (isTauriRuntime ? invoke<T>(command, args) : Promise.reject(unavailable()));

type Target = { projectPath: string | null; settings: MediaSettings };
const where = ({ projectPath, settings }: Target) => ({ projectPath, storage: settings.attachments.storage, maxMb: settings.attachments.maxMb });

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp'];

export function formatBytes(bytes: number): string {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Salva bytes (imagem colada, áudio gravado). O backend decide o tipo pela assinatura do arquivo. */
export async function saveMediaBytes(bytes: Uint8Array, hint: string, target: Target): Promise<MediaFile> {
  return call<MediaFile>('media_save_bytes', { dataBase64: bytesToBase64(bytes), hint, ...where(target) });
}

export const importMediaFile = (path: string, target: Target) => call<MediaFile>('media_import_file', { path, ...where(target) });
export const captureScreenshot = (mode: CaptureMode, target: Target) => call<CaptureResult>('media_capture_screenshot', { mode, ...where(target) });
export const mediaPreview = (path: string) => call<string | null>('media_preview', { path });
export const mediaExport = (source: string, destination: string, overwrite: boolean) => call<void>('media_export', { source, destination, overwrite });
export const mediaDelete = (path: string) => call<boolean>('media_delete', { path });
export const mediaUsage = () => call<MediaUsage>('media_usage');
export const mediaClear = () => call<number>('media_clear');
export const mediaTranscribe = (path: string, language: string, executable: string, model: string) => call<string>('media_transcribe', { path, language, executable, model });
export const detectTranscriberModel = () => (isTauriRuntime ? invoke<string | null>('media_detect_model') : Promise.resolve(null));
export const detectTranscriber = () => (isTauriRuntime ? invoke<string | null>('media_detect_transcriber') : Promise.resolve(null));
export const openPrivacySettings = (kind: 'microphone' | 'screen') => call<void>('media_open_privacy_settings', { kind });
export const agentMediaSupport = () => (isTauriRuntime ? invoke<AgentMediaSupport[]>('media_agent_support') : Promise.resolve([] as AgentMediaSupport[]));

/** Escolhe imagens no disco (seletor nativo). */
export async function pickImages(): Promise<string[]> {
  if (!isTauriRuntime) return [];
  const chosen = await open({ multiple: true, filters: [{ name: 'Imagens', extensions: IMAGE_EXTENSIONS }] });
  if (!chosen) return [];
  return Array.isArray(chosen) ? chosen : [chosen];
}

/** "Salvar como…": o usuário escolhe nome e destino; só sobrescreve se confirmar (o backend recusa por padrão). */
export async function saveMediaAs(file: MediaFile, confirmOverwrite: () => Promise<boolean>): Promise<string | null> {
  if (!isTauriRuntime) return null;
  const destination = await save({ defaultPath: file.name });
  if (!destination) return null;
  try {
    await mediaExport(file.path, destination, false);
  } catch (caught) {
    if (!String(caught instanceof Error ? caught.message : caught).includes('já existe')) throw caught;
    if (!(await confirmOverwrite())) return null;
    await mediaExport(file.path, destination, true);
  }
  return destination;
}

// ---------------------------------------------------------------------------------------------------------------
// Validação no cliente (o backend é a autoridade; isto dá erro imediato e legível)
// ---------------------------------------------------------------------------------------------------------------

export function sniffMime(head: Uint8Array): string | null {
  const starts = (...bytes: number[]) => bytes.every((byte, index) => head[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38) && (head[4] === 0x37 || head[4] === 0x39) && head[5] === 0x61) return 'image/gif';
  if (head.length > 12 && starts(0x52, 0x49, 0x46, 0x46) && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) return 'image/webp';
  return null;
}

export type ValidationResult = { ok: true; mime: string } | { ok: false; reason: string };

/** `Blob.arrayBuffer()` quando existe; senão FileReader (ambientes sem a API moderna). */
async function readBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('não foi possível ler o arquivo'));
    reader.readAsArrayBuffer(blob);
  });
}

export async function validateImageFile(file: File, settings: MediaSettings): Promise<ValidationResult> {
  if (file.size === 0) return { ok: false, reason: `${file.name || 'arquivo'} está vazio.` };
  const limit = settings.attachments.maxMb * 1024 * 1024;
  if (file.size > limit) return { ok: false, reason: `${file.name || 'imagem'} tem ${formatBytes(file.size)} e o limite é ${settings.attachments.maxMb} MB (Configurações → Voz e Mídia).` };
  const mime = sniffMime(new Uint8Array(await readBuffer(file.slice(0, 16))));
  if (!mime) return { ok: false, reason: `${file.name || 'arquivo'} não é uma imagem PNG, JPEG, GIF ou WebP válida.` };
  if (!allowsMime(settings, mime)) return { ok: false, reason: `O formato ${mime.replace('image/', '').toUpperCase()} está desativado em Configurações → Voz e Mídia.` };
  return { ok: true, mime };
}

export async function fileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await readBuffer(file));
}

/** Imagens presentes numa área de transferência / arraste (colar com Cmd+V/Ctrl+V ou soltar arquivos). */
export function imagesFromTransfer(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (files.length === 0) for (const file of Array.from(data.files ?? [])) if (file.type.startsWith('image/')) files.push(file);
  return files;
}

export const hasNonImageFiles = (data: DataTransfer | null): boolean => Array.from(data?.files ?? []).some((file) => !file.type.startsWith('image/'));

// ---------------------------------------------------------------------------------------------------------------
// Capacidade por agente
// ---------------------------------------------------------------------------------------------------------------

export function imageSupport(support: AgentMediaSupport[], agentId: string): AgentMediaSupport['image'] {
  return support.find((item) => item.agentId === agentId)?.image ?? 'none';
}
