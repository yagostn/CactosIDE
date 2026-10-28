import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../../lib/runtime';

/** Comandos do backend específicos do Canvas (um único lugar para validar contratos e erros). */
export async function openInIterm(projectPath: string): Promise<void> {
  if (!isTauriRuntime) throw new Error('Disponível apenas na janela desktop.');
  await invoke('open_in_iterm', { projectPath });
}

export type AttachmentInfo = { name: string; size: number; mime: string; isImage: boolean; exists: boolean };

export async function attachmentInfo(path: string): Promise<AttachmentInfo> {
  if (!isTauriRuntime) throw new Error('Anexos exigem a janela desktop.');
  return invoke<AttachmentInfo>('attachment_info', { path });
}

/** Miniatura (data URL) de imagens pequenas; nunca lê outros tipos de arquivo. */
export async function attachmentPreview(path: string): Promise<string | null> {
  if (!isTauriRuntime) return null;
  return invoke<string | null>('attachment_preview', { path });
}

export async function revealAttachment(path: string): Promise<void> {
  if (!isTauriRuntime) throw new Error('Disponível apenas na janela desktop.');
  await invoke('reveal_attachment', { path });
}

/** Exporta texto para um arquivo .md/.txt escolhido pelo usuário no diálogo nativo de salvar. */
export async function exportText(content: string, defaultName: string): Promise<boolean> {
  if (!isTauriRuntime) throw new Error('Exportar exige a janela desktop.');
  const { save } = await import('@tauri-apps/plugin-dialog');
  const target = await save({ defaultPath: defaultName, filters: [{ name: 'Texto', extensions: ['md', 'txt'] }] });
  if (!target) return false;
  await invoke('write_text_export', { path: target, content });
  return true;
}

export type BrowserProbe = { finalUrl: string; status: number | null; embeddable: boolean; reason: string | null };

export async function browserProbe(url: string): Promise<BrowserProbe> {
  if (!isTauriRuntime) throw new Error('A verificação de sites exige a janela desktop.');
  return invoke<BrowserProbe>('browser_probe', { url });
}
export async function openBrowserWindow(input: { nodeId: string; workspaceId: string; title: string; url: string; profile: 'isolated' | 'workspace' | 'global' }): Promise<void> {
  if (!isTauriRuntime) throw new Error('A janela do navegador exige a janela desktop.');
  await invoke('open_browser_window', input);
}
export async function browserWindowAction(nodeId: string, action: 'back' | 'forward' | 'reload' | 'navigate' | 'focus', url?: string): Promise<void> {
  await invoke('browser_window_action', { nodeId, action, url: url ?? null });
}
export async function closeBrowserWindow(nodeId: string): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('close_browser_window', { nodeId });
}
export async function browserWindowExists(nodeId: string): Promise<boolean> {
  if (!isTauriRuntime) return false;
  return invoke<boolean>('browser_window_exists', { nodeId });
}

export type EmbedBounds = { x: number; y: number; width: number; height: number; zoom: number; visible: boolean };
/** Cria/posiciona/oculta o WebView real embutido no painel (coordenadas lógicas da janela principal). */
export async function browserEmbedSync(input: { nodeId: string; workspaceId: string; url: string; profile: 'isolated' | 'workspace' | 'global'; bounds: EmbedBounds }): Promise<void> {
  if (!isTauriRuntime) return;
  await invoke('browser_embed_sync', input);
}
