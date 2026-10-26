import { useEffect, useState } from 'react';
import { readJson, writeJson } from '../../lib/safe-storage';

export const STATUS_PREFS_KEY = 'cactos-ide.status-bar.v1';
export type StatusItemId = 'host' | 'branch' | 'agents' | 'alerts' | 'counts';
export const STATUS_ITEM_LABELS: Record<StatusItemId, string> = {
  host: 'Host (Local/SSH)',
  branch: 'Projeto e branch',
  agents: 'Agentes e cotas',
  alerts: 'Alertas',
  counts: 'Terminais e canvas',
};
export type StatusPrefs = Record<StatusItemId, boolean>;
const DEFAULTS: StatusPrefs = { host: true, branch: true, agents: true, alerts: true, counts: true };

export function readStatusPrefs(): StatusPrefs {
  const saved = readJson<Partial<StatusPrefs>>(STATUS_PREFS_KEY, {}, (value): value is Partial<StatusPrefs> => typeof value === 'object' && value !== null);
  return Object.fromEntries((Object.keys(DEFAULTS) as StatusItemId[]).map((key) => [key, saved[key] !== false])) as StatusPrefs;
}

export function useStatusPrefs() {
  const [prefs, setPrefs] = useState<StatusPrefs>(readStatusPrefs);
  useEffect(() => writeJson(STATUS_PREFS_KEY, prefs), [prefs]);
  return { prefs, toggle: (id: StatusItemId) => setPrefs((current) => ({ ...current, [id]: !current[id] })) };
}
