import { beforeEach, describe, expect, it } from 'vitest';
import { isTelemetryConsentEnabled, PREFERENCES_STORAGE_KEY } from './preferences-storage';

describe('preferences-storage', () => {
  beforeEach(() => localStorage.clear());

  it('mantém a telemetria desativada sem consentimento explícito', () => {
    expect(isTelemetryConsentEnabled()).toBe(false);
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ theme: 'Obsidian' }));
    expect(isTelemetryConsentEnabled()).toBe(false);
  });

  it('reconhece somente o valor booleano de consentimento', () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ telemetryConsent: true }));
    expect(isTelemetryConsentEnabled()).toBe(true);
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ telemetryConsent: 'true' }));
    expect(isTelemetryConsentEnabled()).toBe(false);
  });
});
