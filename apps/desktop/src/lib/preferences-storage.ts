export const PREFERENCES_STORAGE_KEY = 'cactos-ide.preferences.v1';

const LEGACY_PREFERENCES_STORAGE_KEY = 'workflow-ide.preferences.v1';

export function readStoredPreferences(): string | null {
  const current = localStorage.getItem(PREFERENCES_STORAGE_KEY);
  if (current !== null) return current;

  const legacy = localStorage.getItem(LEGACY_PREFERENCES_STORAGE_KEY);
  if (legacy !== null) {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, legacy);
    return legacy;
  }

  return null;
}
