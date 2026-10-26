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

export function isTelemetryConsentEnabled(): boolean {
  try {
    const stored = readStoredPreferences();
    if (!stored) return false;
    const preferences = JSON.parse(stored) as { telemetryConsent?: unknown };
    return preferences.telemetryConsent === true;
  } catch {
    return false;
  }
}

/** Preferência de privacidade: buscar avatar público do owner GitHub (padrão: ligado). */
export function isGithubAvatarEnabled(): boolean {
  try {
    const stored = readStoredPreferences();
    if (!stored) return true;
    return (JSON.parse(stored) as { githubAvatars?: unknown }).githubAvatars !== false;
  } catch {
    return true;
  }
}
