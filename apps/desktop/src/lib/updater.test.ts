import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startUpdateChecks, type UpdateProgress } from './updater';

const mocks = vi.hoisted(() => ({
  getBundleType: vi.fn(async () => 'app'),
  getVersion: vi.fn(async () => '0.1.0'),
  invoke: vi.fn(async () => ({ configured: true, reason: 'updater_assinado_configurado' })),
  open: vi.fn(),
  relaunch: vi.fn(async () => undefined),
  check: vi.fn(),
  getPlatformInfo: vi.fn(async () => ({ os: 'macos', architecture: 'aarch64' })),
}));

vi.mock('@tauri-apps/api/app', () => ({
  getBundleType: mocks.getBundleType,
  getVersion: mocks.getVersion,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: mocks.relaunch }));
vi.mock('@tauri-apps/plugin-shell', () => ({ open: mocks.open }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: mocks.check }));
vi.mock('./runtime', () => ({
  isTauriRuntime: true,
  getPlatformInfo: mocks.getPlatformInfo,
}));

let updater: typeof import('./updater');

describe('updater', () => {
  beforeAll(async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    updater = await import('./updater');
  });

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    mocks.invoke.mockResolvedValue({ configured: true, reason: 'updater_assinado_configurado' });
    mocks.getVersion.mockResolvedValue('0.1.0');
    mocks.getBundleType.mockResolvedValue('app');
    mocks.getPlatformInfo.mockResolvedValue({ os: 'macos', architecture: 'aarch64' });
  });

  it('exibe sistema e arquitetura do processo nativo, sem depender do user agent WebKit', async () => {
    expect(updater.formatPlatformLabel('macos', 'aarch64')).toBe('macOS · Apple Silicon (arm64)');
    expect(updater.formatPlatformLabel('macos', 'x86_64')).toBe('macOS · Intel (x86_64)');
    expect(updater.formatPlatformLabel('windows', 'x86_64')).toBe('Windows · x86_64');
    expect(updater.formatPlatformLabel('windows', 'aarch64')).toBe('Windows · ARM64');
    expect(await updater.getAppUpdateInfo()).toMatchObject({
      version: '0.1.0',
      platform: 'macOS · Apple Silicon (arm64)',
    });
    expect(mocks.getPlatformInfo).toHaveBeenCalledOnce();
  });

  it('compara semver sem permitir downgrade e respeita prerelease', () => {
    expect(updater.compareVersions('0.2.0', '0.1.9')).toBeGreaterThan(0);
    expect(updater.compareVersions('0.2.0-beta.1', '0.2.0')).toBeLessThan(0);
    expect(updater.compareVersions('v0.2.0+build.4', '0.2.0')).toBe(0);
    expect(updater.compareVersions('0.2.0', '0.2.0')).toBe(0);
    expect(() => updater.compareVersions('0.2.0-qa.1', '0.2.0')).not.toThrow();
    expect(() => updater.compareVersions('versao-invalida', '0.2.0')).toThrow();
  });

  it('ignora Beta retornada para uma instalação de Produção', async () => {
    const candidate = { version: '0.2.0-beta.2', close: vi.fn(async () => undefined) };
    mocks.check.mockResolvedValue(candidate);
    const result = await updater.checkForUpdates();
    expect(result).toMatchObject({
      available: false,
      reason: 'canal_remoto_incorreto',
      channel: 'production',
    });
    expect(candidate.close).toHaveBeenCalledOnce();
  });

  it('mantém Alpha no canal Alpha e recusa promoção implícita para Beta', async () => {
    mocks.getVersion.mockResolvedValue('0.2.0-alpha.1');
    const candidate = { version: '0.2.0-beta.1', close: vi.fn(async () => undefined) };
    mocks.check.mockResolvedValue(candidate);
    const result = await updater.checkForUpdates();
    expect(result).toMatchObject({
      available: false,
      reason: 'canal_remoto_incorreto',
      channel: 'alpha',
    });
    expect(candidate.close).toHaveBeenCalledOnce();
  });

  it('ignora Produção retornada indevidamente pelo endpoint Beta', async () => {
    mocks.getVersion.mockResolvedValue('0.2.0-beta.1');
    const candidate = { version: '0.2.0', close: vi.fn(async () => undefined) };
    mocks.check.mockResolvedValue(candidate);
    const result = await updater.checkForUpdates();
    expect(result).toMatchObject({ available: false, reason: 'canal_remoto_incorreto' });
    expect(candidate.close).toHaveBeenCalledOnce();
  });

  it('normaliza notas externas como texto limitado', () => {
    expect(updater.sanitizeReleaseNotes('<script>alert(1)</script><b>Correção</b>\u0000')).toBe(
      'alert(1)Correção',
    );
    expect(updater.sanitizeReleaseNotes('')).toBeNull();
  });

  it('registra a tentativa de verificação mesmo quando o build não tem updater configurado', async () => {
    mocks.invoke.mockResolvedValue({
      configured: false,
      reason: 'chave_publica_ou_endpoint_ausente_no_build',
    });

    const result = await updater.checkForUpdates();

    expect(result).toMatchObject({ configured: false, available: false });
    expect(updater.readUpdatePreferences().lastCheckAt).toEqual(expect.any(String));
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it('traduz códigos internos conhecidos do updater para mensagens legíveis', () => {
    expect(updater.describeUpdaterReason('chave_publica_ou_endpoint_ausente_no_build')).toMatch(
      /não foi configurado com a chave pública e o endpoint/,
    );
    expect(updater.describeUpdaterReason('janela_tauri_necessaria')).toMatch(
      /somente no app desktop/,
    );
    expect(updater.describeUpdaterReason('falha de rede')).toBe('falha de rede');
    expect(updater.describeUpdaterReason(null)).toBeNull();
  });

  it('persiste preferências seguras e mantém defaults quando o storage está inválido', () => {
    expect(updater.readUpdatePreferences()).toEqual(updater.defaultUpdatePreferences());
    updater.updateUpdatePreferences({ autoCheck: false, autoDownload: true, channel: 'beta' });
    expect(updater.readUpdatePreferences()).toMatchObject({
      autoCheck: false,
      autoDownload: true,
      channel: 'production',
    });
    localStorage.setItem('cactos-ide.updater.v1', '{invalido');
    expect(updater.readUpdatePreferences()).toEqual(updater.defaultUpdatePreferences());
  });

  it('reinicia explicitamente após instalar em qualquer sistema operacional', async () => {
    const update = {
      version: '0.2.0',
      body: 'Correções',
      date: '2026-10-24T00:00:00Z',
      downloadAndInstall: vi.fn(async (handler: (event: unknown) => void) => {
        handler({ event: 'Started', data: { contentLength: 2 } });
        handler({ event: 'Progress', data: { chunkLength: 2 } });
        handler({ event: 'Finished', data: {} });
      }),
      close: vi.fn(async () => undefined),
    };
    mocks.check.mockResolvedValue(update);

    const checked = await updater.checkForUpdates({ ignoreDismissed: true });
    expect(checked.available).toBe(true);
    await updater.installAvailableUpdate();

    expect(update.downloadAndInstall).toHaveBeenCalledOnce();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
  });

  it('pode parar em pronto quando a preferência exige confirmação do reinício', async () => {
    const update = {
      version: '0.3.0',
      body: 'Atualização',
      downloadAndInstall: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    };
    const progress: UpdateProgress[] = [];
    mocks.check.mockResolvedValue(update);

    await updater.checkForUpdates({ ignoreDismissed: true });
    await updater.installAvailableUpdate((value) => progress.push(value), { restart: false });

    expect(progress.at(-1)?.phase).toBe('ready');
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });

  it('recusa atualização de versão igual ou inferior', async () => {
    mocks.getVersion.mockResolvedValue('0.4.0');
    const candidate = { version: '0.3.9', close: vi.fn(async () => undefined) };
    mocks.check.mockResolvedValue(candidate);
    const result = await updater.checkForUpdates();
    expect(result).toMatchObject({ available: false, reason: 'versao_remota_nao_superior' });
    expect(candidate.close).toHaveBeenCalledOnce();
  });

  it('falha de download ou assinatura não marca a versão como instalada nem reinicia', async () => {
    const candidate = {
      version: '0.5.0',
      downloadAndInstall: vi.fn(async () => {
        throw new Error('signature invalid');
      }),
      close: vi.fn(async () => undefined),
    };
    mocks.check.mockResolvedValue(candidate);
    await updater.checkForUpdates();
    await expect(updater.installAvailableUpdate()).rejects.toThrow('signature invalid');
    expect(updater.readUpdatePreferences().lastUpdatedAt).toBeNull();
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });

  it('não reinicia se a verificação final detectar trabalho em andamento', async () => {
    const update = {
      version: '0.4.0',
      body: 'Atualização',
      downloadAndInstall: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    };
    const beforeRestart = vi.fn(async () => false);
    const progress: UpdateProgress[] = [];
    mocks.check.mockResolvedValue(update);

    await updater.checkForUpdates({ ignoreDismissed: true });
    await updater.installAvailableUpdate((value) => progress.push(value), { beforeRestart });

    expect(beforeRestart).toHaveBeenCalledOnce();
    expect(progress.at(-1)?.phase).toBe('ready');
    expect(mocks.relaunch).not.toHaveBeenCalled();
  });
});

describe('startUpdateChecks', () => {
  it('verifica ao abrir, repete a cada intervalo e nunca em paralelo', async () => {
    vi.useFakeTimers();
    let release: (() => void) | undefined;
    const run = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const stop = startUpdateChecks({
      run,
      initialDelayMs: 1_000,
      intervalMs: 10_000,
      visible: () => true,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(1);
    release?.();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(2);
    stop();
    release?.();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('respeita preferência desligada, janela oculta e falha de rede sem lançar', async () => {
    vi.useFakeTimers();
    const run = vi.fn(() => Promise.reject(new Error('offline')));
    let enabled = false;
    let visible = true;
    const stop = startUpdateChecks({
      run,
      enabled: () => enabled,
      visible: () => visible,
      initialDelayMs: 100,
      intervalMs: 1_000,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(run).not.toHaveBeenCalled();
    enabled = true;
    visible = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(run).not.toHaveBeenCalled();
    visible = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(run).toHaveBeenCalledTimes(2);
    stop();
    vi.useRealTimers();
  });
});
