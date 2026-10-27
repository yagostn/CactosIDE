import { useSyncExternalStore } from 'react';
import { getMediaSettingsSnapshot, subscribeMediaSettings, type MediaSettings } from '../../lib/media-settings';

/** Configurações de Voz e Mídia, reativas: mudar em Configurações vale na hora para o chat e o Canvas. */
export function useMediaSettings(): MediaSettings {
  return useSyncExternalStore(subscribeMediaSettings, getMediaSettingsSnapshot, getMediaSettingsSnapshot);
}
