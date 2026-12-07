import { useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { AgentSessionRecord, Project } from '@cactos-ide/shared-types';
import { AGENT_CATALOG } from '../../lib/agent-catalog';
import { hostSettings, useAgentSettings, type CustomAgent } from '../../lib/agent-settings';
import { projectHostId } from '../../lib/agent-meta';
import { bindAgentEvents } from '../../lib/agent-monitor/events';
import { deriveActivity, nextScanDelay, scanBasename, type ActivityView } from '../../lib/agent-monitor/activity';
import { capabilitiesFor } from '../../lib/agent-monitor/providers';
import { externalMonitoringEnabled, persistUsageSample, readMonitorPrefs, subscribeMonitor, type MonitorPrefs } from '../../lib/agent-monitor/history';
import { EMPTY_SCAN, type MonitorSignal, type ProcessScan, type ScanMatch } from '../../lib/agent-monitor/contract';
import { isTauriRuntime, probeExecutable, scanAgentProcesses } from '../../lib/runtime';
import type { AgentStatus } from '../status-bar/status-model';

export type SignalMark = { at: number; signal: MonitorSignal };

export type MonitorCard = {
  status: AgentStatus;
  activity: ActivityView;
  custom: boolean;
  enabled: boolean;
  executable: string;
  signature: string;
};

const probeCache = new Map<string, { at: number; installed: boolean; version: string | null; path: string | null }>();
const PROBE_TTL = 5 * 60_000;

async function probeName(executable: string, signal: AbortSignal): Promise<{ installed: boolean; version: string | null; path: string | null }> {
  const cached = probeCache.get(executable);
  if (cached && Date.now() - cached.at < PROBE_TTL) return cached;
  if (signal.aborted) return { installed: false, version: null, path: null };
  try {
    const probe = await probeExecutable(executable, [], false);
    const value = { at: Date.now(), installed: probe.found && probe.executable, version: probe.version, path: probe.path };
    probeCache.set(executable, value);
    return value;
  } catch {
    return { installed: false, version: null, path: null };
  }
}

async function mapPool<T>(items: T[], limit: number, task: (item: T) => Promise<void>, signal: AbortSignal): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length && !signal.aborted) {
      const index = cursor;
      cursor += 1;
      await task(items[index]);
    }
  });
  await Promise.all(workers);
}

function dedupeStatuses(statuses: AgentStatus[]): AgentStatus[] {
  const map = new Map<string, AgentStatus>();
  for (const status of statuses) {
    const previous = map.get(status.id);
    if (!previous || (!previous.quota && status.quota) || (previous.version == null && status.version)) map.set(status.id, status);
  }
  return [...map.values()];
}

export function useAgentMonitor(project: Project | null, sessions: AgentSessionRecord[], statuses: AgentStatus[], active: boolean) {
  const settings = useAgentSettings();
  const hostId = project ? projectHostId(project.path) : 'local';
  const host = hostSettings(settings, hostId);
  const [prefs, setPrefs] = useState<MonitorPrefs>(readMonitorPrefs);
  const [scan, setScan] = useState<ProcessScan>(EMPTY_SCAN);
  const [extras, setExtras] = useState<AgentStatus[]>([]);
  const [signals, setSignals] = useState<Record<string, SignalMark[]>>({});
  const [now, setNow] = useState(() => Date.now());
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const failureRef = useRef(0);
  const mountedRef = useRef(true);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const hostRef = useRef(host);
  hostRef.current = host;
  const customKey = host.custom.map((agent) => `${agent.id}:${agent.path ?? ''}:${agent.executable}`).join('|');

  useEffect(() => subscribeMonitor(() => setPrefs(readMonitorPrefs())), []);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isTauriRuntime) return;
    let stop = () => undefined as void;
    let disposed = false;
    void bindAgentEvents(listen, (signal, sessionId) => {
      const session = sessionsRef.current.find((item) => item.id === sessionId);
      if (!session) return;
      setSignals((current) => {
        const list = [...(current[session.agentId] ?? []), { at: Date.now(), signal }].slice(-8);
        return { ...current, [session.agentId]: list };
      });
    }).then((cleanup) => {
      if (disposed) cleanup();
      else stop = cleanup;
    });
    return () => {
      disposed = true;
      stop();
    };
  }, []);

  const merged = useMemo(() => dedupeStatuses(statuses), [statuses]);
  const knownIds = useMemo(() => new Set(merged.map((status) => status.id)), [merged]);

  useEffect(() => {
    if (!active || !isTauriRuntime || project?.path.startsWith('ssh://')) return;
    const pending = [
      ...AGENT_CATALOG.filter((agent) => !knownIds.has(agent.id)).map((agent) => ({ id: agent.id, name: agent.name, provider: agent.vendor, executable: agent.executable, custom: false })),
      ...hostRef.current.custom.filter((agent) => !knownIds.has(agent.id)).map((agent) => ({ id: agent.id, name: agent.name, provider: 'Personalizado', executable: agent.path || agent.executable, custom: true })),
    ];
    if (pending.length === 0) {
      setExtras([]);
      return;
    }
    const controller = new AbortController();
    void mapPool(pending, 4, async (agent) => {
      const probe = await probeName(agent.executable, controller.signal);
      if (controller.signal.aborted) return;
      if (!probe.installed && !agent.custom) return;
      const status: AgentStatus = {
        id: agent.id, provider: agent.provider, name: agent.name, shortName: agent.name.split(' ')[0] ?? agent.name,
        installed: probe.installed, version: probe.version, runningSessions: 0, quota: null,
        quotaNote: probe.installed ? 'Dados não disponibilizados pelo provedor.' : 'Executável não encontrado.',
      };
      setExtras((current) => {
        const rest = current.filter((item) => item.id !== status.id);
        return probe.installed || agent.id.startsWith('custom-') ? [...rest, status] : rest;
      });
    }, controller.signal);
    return () => controller.abort();
  }, [active, customKey, knownIds, project?.path]);

  const roster = useMemo(() => {
    const fromCustom: AgentStatus[] = host.custom
      .filter((agent) => !knownIds.has(agent.id) && !extras.some((item) => item.id === agent.id))
      .map((agent) => ({
        id: agent.id,
        provider: 'Personalizado',
        name: agent.name,
        shortName: agent.name.split(' ')[0] || agent.name,
        installed: false,
        version: null,
        runningSessions: 0,
        quota: null,
        quotaNote: 'Executável ainda não verificado.',
      }));
    return dedupeStatuses([...merged, ...extras, ...fromCustom]);
  }, [merged, extras, host.custom, knownIds]);

  const names = useMemo(() => {
    const list: string[] = [];
    for (const status of roster) {
      if (!externalMonitoringEnabled(prefs, status.id)) continue;
      const executable = status.installed ? (host.custom.find((agent) => agent.id === status.id)?.path || host.custom.find((agent) => agent.id === status.id)?.executable || AGENT_CATALOG.find((agent) => agent.id === status.id)?.executable || status.id) : '';
      const base = executable ? scanBasename(executable) : null;
      if (base && !list.includes(base)) list.push(base);
    }
    return list;
  }, [roster, prefs, host.custom]);

  const refreshScan = useRef<(force?: boolean) => void>(() => undefined);
  refreshScan.current = (force = false) => {
    if (!isTauriRuntime || project?.path.startsWith('ssh://') || names.length === 0) {
      setScan({ available: !project?.path.startsWith('ssh://'), reason: project?.path.startsWith('ssh://') ? 'Workspace remoto: processos deste computador não representam o host SSH.' : names.length === 0 ? 'Nenhum executável habilitado para leitura.' : null, observedAt: Date.now() / 1000, method: 'skipped', matches: [] });
      return;
    }
    void scanAgentProcesses(names, force).then((result) => {
      if (!mountedRef.current) return;
      failureRef.current = result.available ? 0 : failureRef.current + 1;
      setScan(result);
    }).catch((caught: unknown) => {
      if (!mountedRef.current) return;
      failureRef.current += 1;
      setScan({ available: false, reason: caught instanceof Error ? caught.message : 'Falha ao listar processos.', observedAt: Date.now() / 1000, method: 'error', matches: [] });
    });
  };

  useEffect(() => {
    if (!active) return;
    let timer = 0;
    let disposed = false;
    const tick = (force: boolean) => {
      window.clearTimeout(timer);
      if (disposed) return;
      if (document.visibilityState === 'hidden') {
        timer = window.setTimeout(() => tick(false), 5_000);
        return;
      }
      refreshScan.current(force);
      timer = window.setTimeout(() => tick(false), nextScanDelay(failureRef.current, prefsRef.current.scanIntervalMs));
    };
    tick(false);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, names.join('|'), project?.path]);

  useEffect(() => {
    for (const status of roster) {
      if (status.quota) persistUsageSample(status.id, status.quota);
    }
  }, [roster]);

  const cards = useMemo<MonitorCard[]>(() => {
    const remote = Boolean(project?.path.startsWith('ssh://'));
    return roster.map((status) => {
      const customAgent: CustomAgent | undefined = host.custom.find((agent) => agent.id === status.id);
      const executable = customAgent?.path || customAgent?.executable || AGENT_CATALOG.find((agent) => agent.id === status.id)?.executable || status.id;
      const base = scanBasename(executable);
      const match: ScanMatch | null = base ? scan.matches.find((item) => item.executable === base) ?? null : null;
      const ownSessions = sessions.filter((session) => session.agentId === status.id);
      const activity = deriveActivity({
        installed: status.installed || ownSessions.some((session) => agentRunning(session.status)),
        runningSessions: status.runningSessions,
        sessions: ownSessions,
        projectPath: project?.path ?? null,
        externalEnabled: externalMonitoringEnabled(prefs, status.id),
        remote,
        scan: scan.method === 'pending' ? null : scan,
        match,
      });
      const enabled = host.agents[status.id]?.enabled !== false;
      const signature = [status.id, status.version ?? '', status.runningSessions, status.quota?.fetchedAt ?? '', status.quotaNote ?? '', status.quota?.windows.map((window) => window.usedPercent).join(',') ?? '', activity.state, activity.detail, enabled, scan.observedAt].join('|');
      return { status, activity, custom: Boolean(customAgent), enabled, executable, signature };
    });
  }, [roster, sessions, project?.path, prefs, scan, host]);

  return { cards, scan, prefs, signals, now, refreshScan: () => refreshScan.current(true), capabilitiesFor };
}

function agentRunning(status: string): boolean {
  return status === 'running' || status === 'waiting' || status === 'paused' || status === 'waiting_approval';
}
