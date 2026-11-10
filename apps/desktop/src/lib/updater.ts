import { getBundleType, getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { open } from '@tauri-apps/plugin-shell';
import { check, type DownloadEvent, type Update } from '@tauri-apps/plugin-updater';
import { getPlatformInfo, isTauriRuntime } from './runtime';

const UPDATER_PREFERENCES_KEY = 'cactos-ide.updater.v1';
const DEFAULT_CHECK_TIMEOUT = 15_000;
const RETRY_DELAYS = [1_000, 3_000];
export type UpdaterStatus = { configured: boolean; reason: string };
export type UpdateChannel = 'production' | 'beta' | 'alpha';
export type UpdatePreferences = {
  autoCheck: boolean;
  autoDownload: boolean;
  installAfterConfirm: boolean;
  askBeforeRestart: boolean;
  notify: boolean;
  channel: UpdateChannel;
  lastCheckAt: string | null;
  lastUpdatedAt: string | null;
  dismissedVersion: string | null;
  remindAfter: string | null;
};
export type UpdateCheck = {
  configured: boolean;
  available: boolean;
  currentVersion: string | null;
  version?: string;
  date?: string;
  notes?: string | null;
  channel: UpdateChannel;
  reason?: string;
};
export type UpdateProgress = {
  phase: 'preparing' | 'downloading' | 'verifying' | 'ready' | 'restarting' | 'failed';
  downloadedBytes: number;
  contentLength: number | null;
};
export type AppUpdateInfo = { version: string | null; bundleType: string | null; platform: string };

export function formatPlatformLabel(os: string, architecture: string): string {
  const normalizedOs = os.toLowerCase();
  const operatingSystem: Record<string, string> = {
    macos: 'macOS',
    darwin: 'macOS',
    windows: 'Windows',
    linux: 'Linux',
  };
  const cpu: Record<string, string> = {
    aarch64:
      normalizedOs === 'macos' || normalizedOs === 'darwin' ? 'Apple Silicon (arm64)' : 'ARM64',
    arm64:
      normalizedOs === 'macos' || normalizedOs === 'darwin' ? 'Apple Silicon (arm64)' : 'ARM64',
    x86_64: normalizedOs === 'macos' || normalizedOs === 'darwin' ? 'Intel (x86_64)' : 'x86_64',
    x86: 'x86',
  };
  const osLabel = operatingSystem[normalizedOs] ?? os;
  const architectureLabel = cpu[architecture.toLowerCase()] ?? architecture;
  return architectureLabel && architectureLabel !== 'unknown'
    ? `${osLabel} · ${architectureLabel}`
    : osLabel;
}

const DEFAULT_PREFERENCES: UpdatePreferences = {
  autoCheck: true,
  autoDownload: false,
  installAfterConfirm: true,
  askBeforeRestart: true,
  notify: true,
  channel: 'production',
  lastCheckAt: null,
  lastUpdatedAt: null,
  dismissedVersion: null,
  remindAfter: null,
};

let pendingUpdate: Update | null = null;

export function defaultUpdatePreferences(): UpdatePreferences {
  return { ...DEFAULT_PREFERENCES };
}

export function readUpdatePreferences(): UpdatePreferences {
  try {
    const raw = localStorage.getItem(UPDATER_PREFERENCES_KEY);
    if (!raw) return defaultUpdatePreferences();
    const saved = JSON.parse(raw) as Partial<UpdatePreferences>;
    return {
      ...DEFAULT_PREFERENCES,
      ...saved,
      autoCheck: saved.autoCheck !== false,
      autoDownload: saved.autoDownload === true,
      installAfterConfirm: saved.installAfterConfirm !== false,
      askBeforeRestart: saved.askBeforeRestart !== false,
      notify: saved.notify !== false,
      channel: 'production',
      lastCheckAt: typeof saved.lastCheckAt === 'string' ? saved.lastCheckAt : null,
      lastUpdatedAt: typeof saved.lastUpdatedAt === 'string' ? saved.lastUpdatedAt : null,
      dismissedVersion: typeof saved.dismissedVersion === 'string' ? saved.dismissedVersion : null,
      remindAfter: typeof saved.remindAfter === 'string' ? saved.remindAfter : null,
    };
  } catch {
    return defaultUpdatePreferences();
  }
}

export function writeUpdatePreferences(preferences: UpdatePreferences): void {
  localStorage.setItem(UPDATER_PREFERENCES_KEY, JSON.stringify(preferences));
}
export function updateUpdatePreferences(patch: Partial<UpdatePreferences>): UpdatePreferences {
  const next = { ...readUpdatePreferences(), ...patch };
  writeUpdatePreferences(next);
  return next;
}

export function getUpdateChannel(version: string | null | undefined): UpdateChannel {
  if (version?.includes('-alpha.')) return 'alpha';
  if (version?.includes('-beta.')) return 'beta';
  return 'production';
}

/** Compara versões semver e impede downgrade acidental. */
export function compareVersions(left: string, right: string): number {
  const parse = (value: string): { numbers: number[]; prerelease: string[] } | null => {
    const match = value
      .trim()
      .replace(/^v/i, '')
      .match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
    return match
      ? {
          numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
          prerelease: match[4]?.split('.') ?? [],
        }
      : null;
  };
  const a = parse(left);
  const b = parse(right);
  if (!a || !b) throw new Error('Versão SemVer inválida.');
  for (let index = 0; index < 3; index += 1)
    if (a.numbers[index] !== b.numbers[index]) return a.numbers[index] < b.numbers[index] ? -1 : 1;
  if (a.prerelease.length === 0 && b.prerelease.length > 0) return 1;
  if (a.prerelease.length > 0 && b.prerelease.length === 0) return -1;
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index += 1) {
    const leftPart = a.prerelease[index];
    const rightPart = b.prerelease[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    const leftNumber = /^\d+$/.test(leftPart) ? Number(leftPart) : null;
    const rightNumber = /^\d+$/.test(rightPart) ? Number(rightPart) : null;
    if (leftNumber !== null && rightNumber !== null) return leftNumber < rightNumber ? -1 : 1;
    if (leftNumber !== null) return -1;
    if (rightNumber !== null) return 1;
    return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

export function sanitizeReleaseNotes(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const text = notes
    .replace(/<[^>]*>/g, '')
    .replaceAll('\0', '')
    .trim();
  return text ? text.slice(0, 20_000) : null;
}

/** Converte códigos internos de estado em mensagens compreensíveis para a UI. */
export function describeUpdaterReason(reason: string | null | undefined): string | null {
  if (!reason) return null;
  const knownReasons: Record<string, string> = {
    chave_publica_ou_endpoint_ausente_no_build:
      'Atualizações indisponíveis: este build não foi configurado com a chave pública e o endpoint de atualização.',
    janela_tauri_necessaria:
      'A verificação de atualizações está disponível somente no app desktop.',
    versao_remota_nao_superior:
      'O serviço informou uma versão que não é mais nova; a atualização foi ignorada.',
    adiada_pelo_usuario: 'Atualização adiada; você poderá verificá-la novamente mais tarde.',
    canal_remoto_incorreto:
      'O endpoint retornou uma versão de outro canal; a atualização foi ignorada.',
    versao_remota_invalida: 'O endpoint retornou uma versão inválida; a atualização foi ignorada.',
  };
  return knownReasons[reason] ?? reason;
}

export async function getUpdaterStatus(): Promise<UpdaterStatus> {
  if (!isTauriRuntime) return { configured: false, reason: 'janela_tauri_necessaria' };
  return invoke<UpdaterStatus>('updater_status');
}

export async function getAppUpdateInfo(): Promise<AppUpdateInfo> {
  const platformInfo = await getPlatformInfo();
  if (!isTauriRuntime)
    return {
      version: null,
      bundleType: null,
      platform: formatPlatformLabel(platformInfo.os, platformInfo.architecture),
    };
  const [version, bundleType] = await Promise.all([getVersion(), getBundleType()]);
  return {
    version,
    bundleType: bundleType ?? null,
    platform: formatPlatformLabel(platformInfo.os, platformInfo.architecture),
  };
}

export function getManualDownloadUrl(): string | null {
  const configured = String(import.meta.env.VITE_CACTOS_RELEASES_URL ?? '').trim();
  if (!configured) return null;
  try {
    return new URL(configured).protocol === 'https:' ? configured : null;
  } catch {
    return null;
  }
}

export async function openManualDownloadPage(): Promise<void> {
  const url = getManualDownloadUrl();
  if (!url) throw new Error('Página de downloads não configurada neste build.');
  await open(url);
}

function isDismissed(version: string, preferences: UpdatePreferences): boolean {
  return (
    preferences.dismissedVersion === version &&
    Boolean(preferences.remindAfter) &&
    new Date(preferences.remindAfter as string).getTime() > Date.now()
  );
}

const inflightChecks = new Map<string, Promise<UpdateCheck>>();

/** Consultas com as mesmas opções que chegam juntas (periódica + botão manual) compartilham UMA ida ao servidor. */
export function checkForUpdates(
  options: { timeout?: number; ignoreDismissed?: boolean } = {},
): Promise<UpdateCheck> {
  // Uma só ida ao servidor por vez e um só `pendingUpdate`; "adiada" é aplicado por chamador, depois.
  let running = inflightChecks.get('check');
  if (!running) {
    running = runUpdateCheck({ timeout: options.timeout, ignoreDismissed: true }).finally(() =>
      inflightChecks.delete('check'),
    );
    inflightChecks.set('check', running);
  }
  return running.then((result) => {
    if (options.ignoreDismissed || !result.available || !result.version) return result;
    return isDismissed(result.version, readUpdatePreferences())
      ? { ...result, available: false, reason: 'adiada_pelo_usuario' }
      : result;
  });
}

async function runUpdateCheck(
  options: { timeout?: number; ignoreDismissed?: boolean } = {},
): Promise<UpdateCheck> {
  const preferences = readUpdatePreferences();
  // “Última verificação” também deve refletir uma tentativa bloqueada por
  // configuração ausente ou indisponibilidade, não apenas consultas bem-sucedidas.
  updateUpdatePreferences({ lastCheckAt: new Date().toISOString() });
  const status = await getUpdaterStatus();
  const info = await getAppUpdateInfo();
  const channel = getUpdateChannel(info.version);
  const base = {
    configured: status.configured,
    currentVersion: info.version,
    channel,
  };
  if (!status.configured) return { ...base, available: false, reason: status.reason };
  const update = await check({ timeout: options.timeout ?? DEFAULT_CHECK_TIMEOUT });
  if (!update) {
    if (pendingUpdate) await pendingUpdate.close().catch(() => undefined);
    pendingUpdate = null;
    return { ...base, available: false };
  }
  if (
    (channel === 'production' && update.version.includes('-')) ||
    (channel === 'beta' && !/^(?:\d+\.){2}\d+-beta\.\d+$/.test(update.version)) ||
    (channel === 'alpha' && !/^(?:\d+\.){2}\d+-alpha\.\d+$/.test(update.version))
  ) {
    await update.close().catch(() => undefined);
    pendingUpdate = null;
    return { ...base, available: false, reason: 'canal_remoto_incorreto' };
  }
  let versionComparison: number;
  try {
    versionComparison = info.version ? compareVersions(update.version, info.version) : 1;
  } catch {
    await update.close().catch(() => undefined);
    pendingUpdate = null;
    return { ...base, available: false, reason: 'versao_remota_invalida' };
  }
  if (versionComparison <= 0) {
    await update.close().catch(() => undefined);
    pendingUpdate = null;
    return { ...base, available: false, reason: 'versao_remota_nao_superior' };
  }
  if (pendingUpdate && pendingUpdate !== update) await pendingUpdate.close().catch(() => undefined);
  pendingUpdate = update;
  const result: UpdateCheck = {
    ...base,
    available: !(!options.ignoreDismissed && isDismissed(update.version, preferences)),
    version: update.version,
    date: update.date,
    notes: sanitizeReleaseNotes(update.body),
  };
  if (!result.available) result.reason = 'adiada_pelo_usuario';
  return result;
}

export async function checkForUpdatesWithRetry(): Promise<UpdateCheck> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt += 1) {
    try {
      return await checkForUpdates();
    } catch (error) {
      lastError = error;
      const delay = RETRY_DELAYS[attempt];
      if (delay === undefined) break;
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Falha ao consultar atualizações.');
}

export function dismissUpdate(version: string): void {
  updateUpdatePreferences({
    dismissedVersion: version,
    remindAfter: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  });
}
export function clearDismissedUpdate(): void {
  updateUpdatePreferences({ dismissedVersion: null, remindAfter: null });
}

export async function installAvailableUpdate(
  onProgress?: (progress: UpdateProgress) => void,
  options: { restart?: boolean; beforeRestart?: () => Promise<boolean> } = {},
): Promise<void> {
  const status = await getUpdaterStatus();
  if (!status.configured)
    throw new Error('Updater assinado ainda não foi configurado neste build.');
  if (!pendingUpdate) {
    const result = await checkForUpdates({ ignoreDismissed: true });
    if (!result.available || !pendingUpdate) throw new Error('Nenhuma atualização disponível.');
  }
  let downloadedBytes = 0;
  let contentLength: number | null = null;
  onProgress?.({ phase: 'preparing', downloadedBytes, contentLength });
  const eventHandler = (event: DownloadEvent) => {
    if (event.event === 'Started') {
      downloadedBytes = 0;
      contentLength = event.data.contentLength ?? null;
      onProgress?.({ phase: 'downloading', downloadedBytes, contentLength });
    } else if (event.event === 'Progress') {
      downloadedBytes += event.data.chunkLength;
      onProgress?.({ phase: 'downloading', downloadedBytes, contentLength });
    } else onProgress?.({ phase: 'verifying', downloadedBytes, contentLength });
  };
  await pendingUpdate.downloadAndInstall(eventHandler, {
    timeout: 20 * 60_000,
    restartAfterInstall: false,
  });
  onProgress?.({ phase: 'ready', downloadedBytes, contentLength });
  await pendingUpdate.close().catch(() => undefined);
  pendingUpdate = null;
  updateUpdatePreferences({
    lastUpdatedAt: new Date().toISOString(),
    dismissedVersion: null,
    remindAfter: null,
  });
  if (options.restart !== false) {
    if (options.beforeRestart && !(await options.beforeRestart())) return;
    onProgress?.({ phase: 'restarting', downloadedBytes, contentLength });
    // `restartAfterInstall: false` é intencional para permitir a confirmação do
    // usuário. Depois que o pacote assinado foi instalado, o reinício explícito
    // precisa ocorrer também no Windows; caso contrário o instalador termina,
    // mas a instância antiga continua aberta e a atualização fica incompleta.
    await relaunch();
  }
}

export async function relaunchInstalledUpdate(): Promise<void> {
  await relaunch();
}

/** Intervalo moderado entre verificações automáticas (sem polling agressivo). */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Agenda a verificação automática: uma depois da abertura (sem bloquear a IDE) e uma a cada `intervalMs`.
 * Nunca duas ao mesmo tempo, não consulta com a janela oculta (volta a consultar ao reaparecer, se já venceu) e
 * respeita a preferência "verificar automaticamente" a cada disparo. Devolve a função que cancela timers e listeners.
 */
export function startUpdateChecks(options: {
  run: () => Promise<void>;
  enabled?: () => boolean;
  initialDelayMs?: number;
  intervalMs?: number;
  visible?: () => boolean;
  now?: () => number;
}): () => void {
  const {
    run,
    enabled = () => true,
    initialDelayMs = 1_500,
    intervalMs = UPDATE_CHECK_INTERVAL_MS,
    now = Date.now,
  } = options;
  const visible =
    options.visible ??
    (() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  let running = false;
  let stopped = false;
  let lastRunAt = 0;
  const tick = async () => {
    if (stopped || running || !enabled() || !visible()) return;
    running = true;
    lastRunAt = now();
    try {
      await run();
    } catch {
      // Endpoint indisponível/offline nunca derruba a IDE; a próxima janela tenta de novo.
    } finally {
      running = false;
    }
  };
  const first = window.setTimeout(() => void tick(), initialDelayMs);
  const every = window.setInterval(() => void tick(), intervalMs);
  const onVisible = () => {
    if (visible() && lastRunAt !== 0 && now() - lastRunAt >= intervalMs) void tick();
  };
  document.addEventListener?.('visibilitychange', onVisible);
  return () => {
    stopped = true;
    window.clearTimeout(first);
    window.clearInterval(every);
    document.removeEventListener?.('visibilitychange', onVisible);
  };
}
