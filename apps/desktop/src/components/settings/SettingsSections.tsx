import { useEffect, useState } from 'react';
import { VscodeImportPanel } from './VscodeImportPanel';
import { askText } from '../shared/dialogs';
import { Check, RefreshCw } from 'lucide-react';
import {
  checkForUpdates,
  describeUpdaterReason,
  getAppUpdateInfo,
  getManualDownloadUrl,
  getUpdateChannel,
  getUpdaterStatus,
  installAvailableUpdate,
  openManualDownloadPage,
  readUpdatePreferences,
  relaunchInstalledUpdate,
  updateUpdatePreferences,
  type UpdateCheck,
  type UpdatePreferences,
  type UpdateProgress,
  type UpdaterStatus,
} from '../../lib/updater';
import {
  configureEnvironmentItem,
  detectEnvironment,
  getUpdateSafety,
  runtimeErrorMessage,
  setEnvironmentItemStatus,
  type EnvironmentItem,
  type EnvironmentSnapshot,
  type LanguageSupport,
  type UpdateSafety,
} from '../../lib/runtime';
import { THEMES, type Preferences } from './preferences';

export function EnvironmentSettings({ projectPath }: { projectPath: string | null }) {
  const [snapshot, setSnapshot] = useState<EnvironmentSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const detect = async () => {
    setBusy(true);
    setMessage('');
    try {
      setSnapshot(await detectEnvironment(projectPath));
    } catch (error) {
      setMessage(runtimeErrorMessage(error, 'Não foi possível detectar o ambiente.'));
    } finally {
      setBusy(false);
    }
  };
  const changeStatus = async (item: EnvironmentItem, status: EnvironmentItem['status']) => {
    if (!snapshot) return;
    try {
      await setEnvironmentItemStatus(
        snapshot.environmentKey,
        snapshot.projectPath,
        item.id,
        status,
      );
      setSnapshot(await detectEnvironment(projectPath));
    } catch (error) {
      setMessage(runtimeErrorMessage(error, 'Não foi possível salvar a decisão.'));
    }
  };
  const configure = async (item: EnvironmentItem) => {
    if (!snapshot) return;
    const executablePath =
      (
        await askText({
          title: `Executável de ${item.name}`,
          label: 'Caminho ou nome do executável',
          defaultValue: item.path ?? '',
        })
      )?.trim() ?? '';
    if (!executablePath) return;
    const rawArguments =
      (
        await askText({
          title: 'Argumentos opcionais',
          label: 'Lista JSON de argumentos',
          placeholder: '["--version"]',
          defaultValue: '[]',
        })
      )?.trim() ?? '[]';
    let arguments_: string[];
    try {
      const parsed: unknown = JSON.parse(rawArguments || '[]');
      if (!Array.isArray(parsed) || parsed.some((value) => typeof value !== 'string'))
        throw new Error('Os argumentos devem ser uma lista JSON de textos.');
      arguments_ = parsed;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Argumentos manuais inválidos.');
      return;
    }
    try {
      await configureEnvironmentItem(
        snapshot.environmentKey,
        snapshot.projectPath,
        item.id,
        executablePath,
        arguments_,
      );
      setSnapshot(await detectEnvironment(projectPath));
      setMessage(
        `${item.name} configurado neste ambiente. A execução continua limitada às capacidades do adapter.`,
      );
    } catch (error) {
      setMessage(runtimeErrorMessage(error, 'Não foi possível salvar a configuração manual.'));
    }
  };
  const copyTask = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setMessage(`Comando copiado: ${command}`);
    } catch {
      setMessage('Não foi possível copiar o comando.');
    }
  };
  return (
    <div className="settings-panel-stack">
      <div className="settings-setting-row">
        <div>
          <div className="settings-setting-title">Ambiente Detectado</div>
          <p className="settings-setting-description">
            Inspeção local sem instalar, executar scripts de terceiros ou enviar dados para a
            Cactos. Para um projeto remoto, abra o projeto SSH e faça a detecção no contexto dele.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void detect()}
          disabled={busy}
          className="settings-reset-button"
        >
          <RefreshCw className={busy ? 'spin' : ''} size={13} />{' '}
          {busy ? 'Detectando…' : 'Detectar novamente'}
        </button>
      </div>
      {!snapshot && (
        <p className="settings-help">
          Nenhuma detecção executada nesta sessão{projectPath ? ` para ${projectPath}` : ''}.
        </p>
      )}
      {snapshot && (
        <>
          <div className="settings-environment-meta">
            <span>
              {snapshot.os} · {snapshot.architecture}
            </span>
            <span>Shell: {snapshot.shell}</span>
            <span>{snapshot.items.filter((item) => item.path).length} ferramentas encontradas</span>
          </div>
          {snapshot.stacks.length > 0 && (
            <section className="settings-import-block">
              <div className="settings-setting-title">Frameworks e stacks detectados</div>
              {snapshot.stacks.map((stack) => (
                <div className="settings-setting-row" key={stack.id}>
                  <div>
                    <div className="settings-setting-title">{stack.name}</div>
                    <p className="settings-setting-description">
                      {stack.source}
                      {stack.version ? ` · ${stack.version}` : ''}
                    </p>
                  </div>
                  <span className="settings-setting-value">Detectado</span>
                </div>
              ))}
            </section>
          )}
          <section className="settings-import-block">
            <div className="settings-setting-title">Linguagens e suporte de edição</div>
            <p className="settings-setting-description">
              Syntax highlighting do Monaco está disponível. Diagnósticos, autocomplete, navegação,
              formatação e debug só aparecem quando a ferramenta correspondente foi encontrada;
              nenhum servidor é iniciado durante a detecção.
            </p>
            {snapshot.languages.map((language) => (
              <LanguageSupportRow key={language.id} language={language} />
            ))}
          </section>
          <section className="settings-import-block">
            <div className="settings-setting-title">Ferramentas, SDKs e agentes</div>
            <p className="settings-setting-description">
              Configuração manual salva somente neste ambiente/projeto. Ela não transforma um CLI
              detectado em adapter compatível.
            </p>
            {snapshot.items.map((item) => (
              <EnvironmentItemRow
                key={item.id}
                item={item}
                onStatus={(status) => void changeStatus(item, status)}
                onConfigure={() => void configure(item)}
              />
            ))}
          </section>
          {snapshot.tasks.length > 0 && (
            <section className="settings-import-block">
              <div className="settings-setting-title">Tarefas sugeridas</div>
              <p className="settings-setting-description">
                Pré-visualização apenas: nenhum comando é executado automaticamente.
              </p>
              {snapshot.tasks.map((task) => (
                <div className="settings-setting-row" key={task.id}>
                  <div>
                    <div className="settings-setting-title">{task.label}</div>
                    <p className="settings-setting-description">
                      <code>{task.command}</code> · {task.reason}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="settings-reset-button"
                    onClick={() => void copyTask(task.command)}
                  >
                    Copiar
                  </button>
                </div>
              ))}
            </section>
          )}
        </>
      )}
      {message && <p className="settings-help">{message}</p>}
    </div>
  );
}

function LanguageSupportRow({ language }: { language: LanguageSupport }) {
  const capabilities = language.capabilities
    .filter((capability) => capability !== 'syntax')
    .map(
      (capability) =>
        ({
          diagnostics: 'diagnósticos',
          completion: 'autocomplete',
          navigation: 'navegação',
          format: 'formatação',
          debug: 'debug',
        })[capability] ?? capability,
    );
  return (
    <div className="settings-setting-row">
      <div className="min-w-0">
        <div className="settings-setting-title">{language.name}</div>
        <p className="settings-setting-description">
          .{language.extensions.join(' · .')} ·{' '}
          {language.executionContext === 'remote' ? 'remoto' : 'local'}
          {language.languageServerVersion ? ` · ${language.languageServerVersion}` : ''}
        </p>
        <p className="settings-help">
          {language.status === 'lsp-available'
            ? `LSP: ${language.languageServer ?? 'servidor detectado'}`
            : 'Somente syntax highlighting nesta máquina'}
          {capabilities.length > 0 ? ` · ${capabilities.join(', ')}` : ''}
        </p>
      </div>
      <span className="settings-setting-value">
        {language.status === 'lsp-available' ? 'LSP disponível' : 'Syntax'}
      </span>
    </div>
  );
}

function EnvironmentItemRow({
  item,
  onStatus,
  onConfigure,
}: {
  item: EnvironmentItem;
  onStatus: (status: EnvironmentItem['status']) => void;
  onConfigure: () => void;
}) {
  const compatibility =
    item.compatibility === 'adapter-supported' || item.compatibility === 'supported'
      ? 'Suporte disponível'
      : item.compatibility === 'detected-only'
        ? 'Detectado · adaptador pendente'
        : item.compatibility === 'unavailable'
          ? 'Não encontrado'
          : item.compatibility;
  const statusLabel =
    item.status === 'active'
      ? 'Ativo'
      : item.status === 'ignored'
        ? 'Ignorado'
        : item.status === 'configure'
          ? item.source === 'manual'
            ? 'Configurado'
            : 'Configurar'
          : item.path
            ? 'Encontrado'
            : 'Ausente';
  return (
    <div className="settings-setting-row">
      <div className="min-w-0">
        <div className="settings-setting-title">{item.name}</div>
        <p className="settings-setting-description">
          {item.category} · {item.version ?? 'versão não informada'}
          {item.path ? ` · ${item.path}` : ''}
        </p>
        <p className="settings-help">
          {compatibility} · origem: {item.source}
          {item.source === 'manual' ? ' · configuração local' : ''}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <span className="settings-setting-value">{statusLabel}</span>
        {item.category !== 'framework' && (
          <button type="button" className="settings-reset-button" onClick={onConfigure}>
            {item.source === 'manual' ? 'Editar' : 'Configurar'}
          </button>
        )}
        {item.path && (
          <button
            type="button"
            className="settings-reset-button"
            onClick={() => onStatus(item.status === 'active' ? 'detected' : 'active')}
          >
            {item.status === 'active' ? 'Desativar' : 'Ativar'}
          </button>
        )}
        <button
          type="button"
          className="settings-reset-button"
          onClick={() => onStatus(item.status === 'ignored' ? 'detected' : 'ignored')}
        >
          {item.status === 'ignored' ? 'Reexibir' : 'Ignorar'}
        </button>
      </div>
    </div>
  );
}

export function VscodeImportSettings(props: {
  preferences: Preferences;
  update: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
}) {
  return <VscodeImportPanel {...props} />;
}

export function UpdaterSettings({ dirtyFileCount }: { dirtyFileCount: number }) {
  const [status, setStatus] = useState<UpdaterStatus | null>(null);
  const [appInfo, setAppInfo] = useState<{
    version: string | null;
    bundleType: string | null;
    platform: string;
  } | null>(null);
  const [result, setResult] = useState<UpdateCheck | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [safety, setSafety] = useState<UpdateSafety | null>(null);
  const [preferences, setPreferences] = useState<UpdatePreferences>(readUpdatePreferences);
  const manualDownloadUrl = getManualDownloadUrl();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void Promise.all([getUpdaterStatus(), getAppUpdateInfo()])
      .then(([nextStatus, nextInfo]) => {
        setStatus(nextStatus);
        setAppInfo(nextInfo);
      })
      .catch((error: Error) => setStatus({ configured: false, reason: error.message }));
  }, []);
  const setUpdaterPreference = (patch: Partial<UpdatePreferences>) =>
    setPreferences(updateUpdatePreferences(patch));
  const inspectUpdateSafety = async () => {
    const nextSafety = await getUpdateSafety().catch((error: unknown) => ({
      safe: false,
      runningTerminals: 0,
      runningProcesses: 0,
      runningAgents: 0,
      runningWorkflows: 0,
      activeSshSessions: 0,
      reasons: [
        error instanceof Error
          ? error.message
          : 'Não foi possível verificar o trabalho em andamento.',
      ],
    }));
    setSafety(nextSafety);
    return dirtyFileCount === 0 && nextSafety.safe;
  };
  const checkUpdate = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await checkForUpdates({ ignoreDismissed: true }));
    } catch (error) {
      setResult({
        configured: Boolean(status?.configured),
        available: false,
        currentVersion: appInfo?.version ?? null,
        channel: getUpdateChannel(appInfo?.version),
        reason: error instanceof Error ? error.message : 'Falha ao consultar atualizações.',
      });
    } finally {
      setBusy(false);
    }
  };
  const installUpdate = async () => {
    if (!result?.available) return;
    if (progress?.phase === 'ready') {
      setBusy(true);
      try {
        if (!(await inspectUpdateSafety())) return;
        await relaunchInstalledUpdate();
      } catch (error) {
        setResult({
          ...result,
          reason: error instanceof Error ? error.message : 'Falha ao reiniciar após a atualização.',
        });
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    setProgress(null);
    if (!(await inspectUpdateSafety())) {
      setBusy(false);
      return;
    }
    try {
      await installAvailableUpdate(setProgress, {
        restart: !preferences.askBeforeRestart,
        beforeRestart: inspectUpdateSafety,
      });
    } catch (error) {
      setProgress({ phase: 'failed', downloadedBytes: 0, contentLength: null });
      setResult({
        ...result,
        available: false,
        reason: error instanceof Error ? error.message : 'Falha ao instalar atualização.',
      });
      setBusy(false);
    }
  };
  const platform = appInfo?.platform || 'plataforma desconhecida';
  return (
    <div className="settings-panel-stack">
      <div className="settings-setting-row">
        <div>
          <div className="settings-setting-title">Versão instalada</div>
          <p className="settings-setting-description">
            {appInfo?.version ?? 'disponível somente na janela desktop'} · {platform}
            {appInfo?.bundleType ? ` · bundle ${appInfo.bundleType}` : ''}
          </p>
        </div>
        <span className="settings-setting-value">
          {status?.configured ? 'Updater configurado' : 'Updater indisponível neste build'}
        </span>
      </div>
      <div className="settings-actions">
        <button
          type="button"
          onClick={() => void checkUpdate()}
          disabled={busy}
          className="settings-reset-button"
        >
          {busy ? 'Verificando…' : 'Verificar agora'}
        </button>
        {result?.available && (
          <button
            type="button"
            onClick={() => void installUpdate()}
            disabled={busy}
            className="settings-reset-button"
          >
            Instalar {result.version}
          </button>
        )}
        {progress?.phase === 'ready' && (
          <button
            type="button"
            onClick={() => void installUpdate()}
            disabled={busy}
            className="settings-reset-button"
          >
            Reiniciar para concluir
          </button>
        )}
      </div>
      <div className="settings-import-block">
        <SwitchRow
          title="Verificar atualizações automaticamente"
          description="A consulta ocorre depois da abertura e não bloqueia o workspace."
          checked={preferences.autoCheck}
          onChange={(value) => setUpdaterPreference({ autoCheck: value })}
        />
        <SwitchRow
          title="Notificar quando houver nova versão"
          checked={preferences.notify}
          onChange={(value) => setUpdaterPreference({ notify: value })}
        />
        <SwitchRow
          title="Baixar atualizações automaticamente"
          description="Indisponível até haver política de download em segundo plano validada para todos os bundles."
          checked={false}
          disabled
          onChange={() => undefined}
        />
        <SwitchRow
          title="Instalar somente após confirmação"
          description="Obrigatório nesta versão para proteger arquivos, PTY, agentes e sessões SSH."
          checked
          onChange={() => undefined}
          disabled
        />
        <SwitchRow
          title="Solicitar antes de reiniciar"
          checked={preferences.askBeforeRestart}
          onChange={(value) => setUpdaterPreference({ askBeforeRestart: value })}
        />
      </div>
      <div className="settings-setting-row">
        <div>
          <div className="settings-setting-title">Canal</div>
          <p className="settings-setting-description">
            O canal é definido pela versão instalada e pelo endpoint assinado no build.
          </p>
        </div>
        <span className="settings-setting-value">
          {appInfo?.version?.includes('-') ? 'Beta' : 'Produção'}
        </span>
      </div>
      <div className="settings-setting-row">
        <div>
          <div className="settings-setting-title">Última verificação</div>
          <p className="settings-setting-description">
            {preferences.lastCheckAt
              ? new Date(preferences.lastCheckAt).toLocaleString('pt-BR')
              : 'Ainda não verificado neste dispositivo'}
          </p>
        </div>
        <span className="settings-setting-value">
          {result?.available
            ? `v${result.version} disponível`
            : (describeUpdaterReason(result?.reason) ?? '—')}
        </span>
      </div>
      {progress && (
        <p className="settings-help">
          {progress.phase === 'downloading'
            ? `Baixando ${progress.downloadedBytes} bytes…`
            : progress.phase === 'verifying'
              ? 'Assinatura verificada pelo updater Tauri.'
              : progress.phase === 'ready'
                ? 'Pronto para instalar.'
                : progress.phase === 'restarting'
                  ? 'Reiniciando…'
                  : progress.phase === 'failed'
                    ? 'Falha na atualização.'
                    : 'Preparando…'}
        </p>
      )}
      {((safety && !safety.safe) || dirtyFileCount > 0) && (
        <p className="settings-help">
          Instalação pausada:{' '}
          {dirtyFileCount > 0 ? `${dirtyFileCount} arquivo(s) têm alterações não salvas. ` : ''}
          {safety && !safety.safe ? `${safety.reasons.join('. ')}. ` : ''}Nenhuma sessão foi
          encerrada.
        </p>
      )}
      {result && (
        <p className="settings-help">
          {result.available
            ? `Versão ${result.version} disponível.${result.notes ? ` ${result.notes}` : ''}`
            : result.reason
              ? `Status: ${describeUpdaterReason(result.reason)}`
              : 'Você está usando a versão mais recente.'}
        </p>
      )}
      <div className="settings-setting-row">
        <div>
          <div className="settings-setting-title">Fallback manual</div>
          <p className="settings-setting-description">
            Use a página de downloads quando o fluxo in-app não estiver disponível para este bundle.
          </p>
        </div>
        <button
          type="button"
          className="settings-reset-button"
          disabled={!manualDownloadUrl}
          onClick={() => void openManualDownloadPage()}
        >
          Baixar instalador manualmente
        </button>
      </div>
      {!status?.configured && (
        <p className="settings-help">
          Este build local não contém chave pública nem endpoint HTTPS. O botão manual fica
          disponível somente quando uma URL HTTPS real é configurada no build.
        </p>
      )}
    </div>
  );
}

export function AppearanceSettings({
  preferences,
  update,
}: {
  preferences: Preferences;
  update: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
}) {
  const popularThemes = new Set(['Dracula', 'One Dark', 'GitHub Dark', 'Tokyo Night', 'Catppuccin Mocha', 'Monokai Pro', 'GitHub Light', 'Nord']);
  return (
    <div className="cx-appearance-settings">
      <section className="settings-block cx-appearance-theme-section">
        <div className="settings-block-header">
          <div>
            <span className="cx-appearance-eyebrow">PERSONALIZAÇÃO</span>
            <h3>Temas da interface</h3>
            <p>Escolha uma paleta para toda a Cactos IDE. Sua seleção é aplicada imediatamente e salva neste dispositivo.</p>
          </div>
          <SwitchRow
            title="Seguir sistema"
            checked={preferences.followSystem}
            onChange={(value) => update('followSystem', value)}
            compact
          />
        </div>
        <div className="cx-appearance-grid-heading"><span>{THEMES.length} temas</span><span>Selecione para visualizar</span></div>
        <div className="settings-theme-grid">
          {THEMES.map((theme) => (
            <button
              key={theme.name}
              type="button"
              aria-label={`Tema ${theme.name}`}
              onClick={() => { if (preferences.followSystem) update('followSystem', false); update('theme', theme.name); }}
              aria-pressed={!preferences.followSystem && preferences.theme === theme.name}
              className={`settings-theme-card ${!preferences.followSystem && preferences.theme === theme.name ? 'active' : ''}`}
            >
              <div className="settings-theme-preview" style={{ background: theme.background }}>
                <div className="settings-theme-sidebar" style={{ background: theme.sidebar }} />
                <div className="settings-theme-window" style={{ background: theme.card }}>
                  <div className="cx-theme-preview-topline"><i style={{ background: theme.foreground }} /><i style={{ background: theme.foreground }} /></div>
                  <div className="cx-theme-preview-content"><i style={{ background: theme.foreground }} /><i style={{ background: theme.foreground }} /><b /></div>
                </div>
              </div>
              <div className="settings-theme-name">
                <span>{theme.name}{popularThemes.has(theme.name) && <small className="cx-theme-popular">Popular</small>}</span>
                {!preferences.followSystem && preferences.theme === theme.name && <Check className="size-3.5" />}
              </div>
            </button>
          ))}
        </div>
      </section>
      <section className="settings-block cx-appearance-display-section" aria-label="Preferências de exibição">
        <div className="settings-block-header"><div><h3>Exibição</h3><p>Idioma e densidade dos elementos da interface.</p></div></div>
        <SelectRow
          title="Idioma"
          value={preferences.language}
          options={['pt-BR', 'en']}
          labels={['Português (BR)', 'English (parcial)']}
          onChange={(value) => update('language', value as Preferences['language'])}
        />
        <SelectRow
          title="Densidade"
          description="A densidade mínima oculta a barra de status e o minimapa."
          value={preferences.density}
          options={['comfortable', 'compact', 'minimal']}
          labels={['Confortável', 'Compacta', 'Mínima']}
          onChange={(value) => update('density', value as Preferences['density'])}
        />
        <SwitchRow
          title="Animações"
          description="Movimentos e indicadores de execução da interface."
          checked={preferences.motion}
          onChange={(value) => update('motion', value)}
        />
      </section>
    </div>
  );
}

export function SelectRow({
  title,
  description,
  value,
  options,
  labels,
  onChange,
}: {
  title: string;
  description?: string;
  value: string;
  options: string[];
  labels?: string[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="settings-setting-row">
      <div>
        <div className="settings-setting-title">{title}</div>
        {description && <p className="settings-setting-description">{description}</p>}
      </div>
      <select
        aria-label={title}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="settings-select"
      >
        {options.map((option, index) => (
          <option key={option} value={option}>
            {labels?.[index] ?? option}
          </option>
        ))}
      </select>
    </div>
  );
}

export function SwitchRow({
  title,
  description,
  checked,
  onChange,
  compact = false,
  disabled = false,
}: {
  title: string;
  description?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  compact?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className={`settings-setting-row ${compact ? 'settings-setting-row-compact' : ''}`}>
      <div>
        <div className="settings-setting-title">{title}</div>
        {description && <p className="settings-setting-description">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-label={title}
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`settings-switch ${checked ? 'active' : ''} ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
      >
        <span />
      </button>
    </div>
  );
}
