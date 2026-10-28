/** Predefinições de tela do navegador do Canvas. Larguras/alturas são o viewport CSS (px lógicos), não a resolução física. */
export type DeviceFrame = 'none' | 'phone' | 'tablet' | 'laptop' | 'monitor';
export type DeviceGroup = 'Painel' | 'Celulares' | 'Tablets' | 'Notebooks' | 'Monitores';
export type DevicePreset = { id: string; label: string; group: DeviceGroup; width: number; height: number; frame: DeviceFrame; android?: boolean };

export const DEVICE_PRESETS: DevicePreset[] = [
  { id: 'fit', label: 'Ajustar ao painel', group: 'Painel', width: 0, height: 0, frame: 'none' },
  // O viewport do "iPhone 18 Pro Max" é uma estimativa (mesma classe do 17 Pro Max); ajuste se a Apple publicar outro.
  { id: 'iphone-18-pro-max', label: 'iPhone 18 Pro Max', group: 'Celulares', width: 440, height: 956, frame: 'phone' },
  { id: 'iphone-16', label: 'iPhone 16', group: 'Celulares', width: 393, height: 852, frame: 'phone' },
  { id: 'iphone-se', label: 'iPhone SE', group: 'Celulares', width: 375, height: 667, frame: 'phone' },
  { id: 'pixel-9-pro', label: 'Google Pixel 9 Pro (Android)', group: 'Celulares', width: 412, height: 915, frame: 'phone', android: true },
  { id: 'galaxy-s25-ultra', label: 'Samsung Galaxy S25 Ultra (Android)', group: 'Celulares', width: 412, height: 915, frame: 'phone', android: true },
  { id: 'ipad-pro-11', label: 'iPad Pro 11"', group: 'Tablets', width: 834, height: 1194, frame: 'tablet' },
  { id: 'ipad-mini', label: 'iPad mini', group: 'Tablets', width: 744, height: 1133, frame: 'tablet' },
  { id: 'galaxy-tab-s9', label: 'Samsung Galaxy Tab S9 (Android)', group: 'Tablets', width: 800, height: 1280, frame: 'tablet', android: true },
  { id: 'macbook-air-13', label: 'MacBook Air 13"', group: 'Notebooks', width: 1470, height: 956, frame: 'laptop' },
  { id: 'macbook-pro-14', label: 'MacBook Pro 14"', group: 'Notebooks', width: 1512, height: 982, frame: 'laptop' },
  { id: 'macbook-pro-16', label: 'MacBook Pro 16"', group: 'Notebooks', width: 1728, height: 1117, frame: 'laptop' },
  { id: 'hd-1366x720', label: 'Notebook HD 1366×720', group: 'Notebooks', width: 1366, height: 720, frame: 'laptop' },
  { id: 'fullhd-1920x1080', label: 'Monitor Full HD 1920×1080', group: 'Monitores', width: 1920, height: 1080, frame: 'monitor' },
  { id: 'wuxga-1920x1200', label: 'Monitor 1920×1200', group: 'Monitores', width: 1920, height: 1200, frame: 'monitor' },
  { id: 'hd-1280x720', label: 'Monitor HD 1280×720', group: 'Monitores', width: 1280, height: 720, frame: 'monitor' },
];

export const DEVICE_GROUPS: DeviceGroup[] = ['Painel', 'Celulares', 'Tablets', 'Notebooks', 'Monitores'];

export const findDevice = (id: unknown): DevicePreset => DEVICE_PRESETS.find((preset) => preset.id === id) ?? DEVICE_PRESETS[0];

/** Moldura (px lógicos) ao redor da tela de cada tipo de aparelho. */
export const FRAME_INSETS: Record<DeviceFrame, { top: number; right: number; bottom: number; left: number }> = {
  none: { top: 0, right: 0, bottom: 0, left: 0 },
  phone: { top: 14, right: 14, bottom: 14, left: 14 },
  tablet: { top: 18, right: 18, bottom: 18, left: 18 },
  laptop: { top: 14, right: 14, bottom: 30, left: 14 },
  monitor: { top: 12, right: 12, bottom: 64, left: 12 },
};

/** Largura/altura efetivas (considera paisagem; notebooks e monitores nunca giram). */
export function deviceSize(preset: DevicePreset, landscape: boolean) {
  const rotates = preset.frame === 'phone' || preset.frame === 'tablet';
  return rotates && landscape ? { width: preset.height, height: preset.width } : { width: preset.width, height: preset.height };
}

/** Escala para caber na área disponível sem nunca ampliar acima de 1. */
export function fitScale(preset: DevicePreset, landscape: boolean, availWidth: number, availHeight: number) {
  const size = deviceSize(preset, landscape);
  const inset = FRAME_INSETS[preset.frame];
  const fullW = size.width + inset.left + inset.right;
  const fullH = size.height + inset.top + inset.bottom;
  if (availWidth <= 0 || availHeight <= 0) return 1;
  return Math.max(0.1, Math.min(1, availWidth / fullW, availHeight / fullH));
}
