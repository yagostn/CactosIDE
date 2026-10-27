/** Ícones padrão para agentes personalizados (SVG próprio, traço neutro que funciona em tema claro e escuro). */
const wrap = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#9aa0a6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON_PRESETS = {
  bot: { label: 'Robô', svg: wrap('<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4"/><circle cx="12" cy="3.5" r="1"/><circle cx="9" cy="14" r="1"/><circle cx="15" cy="14" r="1"/>') },
  terminal: { label: 'Terminal', svg: wrap('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>') },
  sparkles: { label: 'Brilho', svg: wrap('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17v4M17 19h4"/>') },
  cpu: { label: 'Chip', svg: wrap('<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="10" y="10" width="4" height="4"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>') },
  zap: { label: 'Raio', svg: wrap('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>') },
  code: { label: 'Código', svg: wrap('<path d="m8 8-5 4 5 4M16 8l5 4-5 4M14 5l-4 14"/>') },
} as const;
export type IconPresetId = keyof typeof ICON_PRESETS;
export const ICON_PRESET_IDS = Object.keys(ICON_PRESETS) as IconPresetId[];

export type CustomIcon = { kind: 'preset'; value: IconPresetId } | { kind: 'image'; value: string };
export const DEFAULT_ICON: CustomIcon = { kind: 'preset', value: 'bot' };

/** Imagem local escolhida pelo usuário: só PNG/JPEG/WebP/SVG como data URL de até 80 KB. */
export const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
export const MAX_ICON_BYTES = 80 * 1024;

export const isValidIcon = (value: unknown): value is CustomIcon => {
  if (typeof value !== 'object' || value === null) return false;
  const icon = value as { kind?: unknown; value?: unknown };
  if (icon.kind === 'preset') return typeof icon.value === 'string' && icon.value in ICON_PRESETS;
  return icon.kind === 'image' && typeof icon.value === 'string' && icon.value.length <= MAX_ICON_BYTES * 1.4 && IMAGE_DATA_URL.test(icon.value);
};

export function iconUrl(icon: CustomIcon): string {
  return icon.kind === 'image' ? icon.value : `data:image/svg+xml;utf8,${encodeURIComponent(ICON_PRESETS[icon.value].svg)}`;
}
