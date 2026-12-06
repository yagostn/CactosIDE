import { useEffect, useState, type ReactNode } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { ArrowRight, ArrowUpRight, Bell, BellRing, Code2, FolderOpen, Globe2, Instagram, Loader2, Palette, ShieldCheck, SlidersHorizontal, Sparkles, TextCursorInput } from 'lucide-react';
import { notifications, NOTIFICATION_LABELS, activeTenant, type NotificationEntry, type NotificationPref } from '../../lib/tenancy';
import { useTenancyStore } from '../../stores/tenancy-store';
import { isTauriRuntime } from '../../lib/runtime';
import type { Project, SshConnection } from '@cactos-ide/shared-types';
import { SshPanel } from '../SshPanel';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { SegmentedControl } from '../ui/Controls';
import { getAppUpdateInfo } from '../../lib/updater';
import { getPlatformInfo, listDirectory, githubAuthStatus, openSystemNotificationSettings, runtimeErrorMessage, type GitHubAuthStatus } from '../../lib/runtime';
import { openAppLink } from '../../lib/app-links';
import { DEFAULT_WORKSPACE_OPTIONS, loadWorkspaceOptions, saveWorkspaceOptions, type WorkspaceOptions } from '../../lib/workspace-options';
import { desktopOs } from '../../lib/platform';
import { AppearanceSettings, SelectRow, SwitchRow, UpdaterSettings, VscodeImportSettings } from './SettingsSections';
import type { Preferences } from './preferences';
import { KeyboardShortcuts } from './KeyboardShortcuts';
import { useStartupStore } from '../../startup/startup-store';
import { TerminalThemeSettings } from './TerminalThemeSettings';
import { AccountsCenter } from './AccountsCenter';
import { McpHub } from './McpHub';
import { MediaSettingsPanel } from './MediaSettings';
import { AgentsCenter } from './AgentsCenter';
import { EditorSettings } from './EditorSettings';
import type { SettingsCategoryId } from './catalog';

export type CategoryContext = {
  preferences: Preferences;
  update: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  reset: () => void;
  /** 'local' ou id da conexão SSH selecionada no topo (categorias por host). */
  hostId: string;
  sshConnections: SshConnection[];
  projectPath: string | null;
  dirtyFileCount: number;
  onOpenTaskHub: () => void;
  onRunAgentLogin?: (agent: { id: string; name: string; path: string; args: readonly string[] }) => void;
  onOpenAgent?: (agent: { id: string; name: string; path: string }) => void;
  onOpenSshTerminal?: (connectionId: string) => void;
  onSshProjectCreated?: (project: Project) => void;
  onNavigateCategory?: (category: SettingsCategoryId) => void;
};

/** Marca o bloco para que a busca do painel possa rolar até ele e destacá-lo. */
export function Setting({ id, children }: { id: string; children: ReactNode }) {
  return <div className="settings-entry" data-setting-id={id}>{children}</div>;
}

const FONTS = ['Geist Mono', 'SF Mono', 'JetBrains Mono', 'Menlo'];
const hostProjectPath = (ctx: CategoryContext) => (ctx.hostId === 'local' ? ctx.projectPath : `ssh://${ctx.hostId}/`);

function GeneralCategory({ preferences, update, reset, dirtyFileCount, onNavigateCategory }: CategoryContext) {
  const startReview = useStartupStore((state) => state.startReview);
  const reopenPersonalization = useStartupStore((state) => state.reopenPersonalization);
  return (
    <div className="cx-general-settings">
      <section className="cx-general-section" aria-labelledby="general-tabs-title">
        <div className="cx-general-section-heading"><div className="cx-general-section-icon"><SlidersHorizontal size={17} /></div><div><h2 id="general-tabs-title">Abas</h2><p>Organize os arquivos e controle o comportamento das abas abertas.</p></div></div>
        <div className="cx-general-panel">
          <Setting id="tab-order"><SelectRow title="Ordem das abas" description="Escolha como as abas aparecem na barra do workspace." value={preferences.tabOrder} options={['recent', 'manual', 'alphabetical']} labels={['Mais recente', 'Ordem manual', 'Ordem alfabética']} onChange={(value) => update('tabOrder', value as Preferences['tabOrder'])} /></Setting>
          <Setting id="preview-tabs"><SwitchRow title="Abas de prévia" description="Abrir um arquivo por clique simples reutiliza a aba de prévia. Editar o arquivo fixa a aba automaticamente." checked={preferences.previewTabs} onChange={(value) => update('previewTabs', value)} /></Setting>
        </div>
      </section>

      <section className="cx-general-section" aria-labelledby="general-workspaces-title">
        <div className="cx-general-section-heading"><div className="cx-general-section-icon"><FolderOpen size={17} /></div><div><h2 id="general-workspaces-title">Espaços de trabalho</h2><p>Acesse a configuração de projetos e a organização dos worktrees.</p></div></div>
        <div className="cx-general-panel">
          <Setting id="workspace-folder"><button type="button" className="cx-general-link-row" onClick={() => onNavigateCategory?.('projects')}><span><strong>Projetos e worktrees</strong><small>Abra as opções de organização e visibilidade dos projetos.</small></span><ArrowRight size={16} /></button></Setting>
        </div>
      </section>

      <section className="cx-general-section" aria-labelledby="general-start-title">
        <div className="cx-general-section-heading">
          <div className="cx-general-section-icon"><Sparkles size={17} /></div>
          <div><h2 id="general-start-title">Comece por aqui</h2><p>Retome a configuração da IDE quando quiser. Suas preferências atuais serão preservadas.</p></div>
        </div>
        <div className="cx-general-panel">
          <Setting id="review-onboarding">
            <div className="settings-setting-row">
              <div><div className="settings-setting-title">Introdução e personalização</div><p className="settings-setting-description">Revise a configuração inicial de agentes, Git, aparência, editor e terminal.</p></div>
              <div className="cx-general-actions">
                <button type="button" className="settings-reset-button" disabled={dirtyFileCount > 0} onClick={startReview}>Rever introdução</button>
                <button type="button" className="settings-reset-button cx-general-primary-action" disabled={dirtyFileCount > 0} onClick={reopenPersonalization}>Personalizar IDE</button>
              </div>
              {dirtyFileCount > 0 && <p className="settings-setting-description cx-general-notice">Salve os arquivos abertos antes de continuar. O assistente ocupa a tela inteira.</p>}
            </div>
          </Setting>
        </div>
      </section>

      <section className="cx-general-section" aria-labelledby="general-confirm-title">
        <div className="cx-general-section-heading">
          <div className="cx-general-section-icon"><ShieldCheck size={17} /></div>
          <div><h2 id="general-confirm-title">Confirmações</h2><p>Defina quando a Cactos deve confirmar uma ação que pode interromper seu trabalho.</p></div>
        </div>
        <div className="cx-general-panel">
          <Setting id="confirm-close-terminal">
            <SwitchRow title="Confirmar antes de fechar terminais em execução" description="Pergunta antes de interromper uma sessão ativa ao fechar a aba. A confirmação vale para qualquer processo em execução no terminal." checked={preferences.confirmCloseRunningTerminal} onChange={(value) => update('confirmCloseRunningTerminal', value)} />
          </Setting>
          <Setting id="confirm-delete-workspace"><SwitchRow title="Confirmar antes de excluir um canvas" description="Mostra um resumo do que será removido e avisa sobre terminais ativos e arquivos com alterações não salvas." checked={preferences.confirmDeleteWorkspace} onChange={(value) => update('confirmDeleteWorkspace', value)} /></Setting>
        </div>
      </section>

      <section className="cx-general-section" aria-labelledby="general-editor-title">
        <div className="cx-general-section-heading"><div className="cx-general-section-icon"><Code2 size={17} /></div><div><h2 id="general-editor-title">Editor</h2><p>Salvamento e opções detalhadas do editor.</p></div></div>
        <div className="cx-general-panel">
          <Setting id="auto-save"><SwitchRow title="Salvamento automático" description="Salva o arquivo após uma pausa de 900 ms. Conflitos com alterações externas continuam protegidos." checked={preferences.autoSave} onChange={(value) => update('autoSave', value)} /></Setting>
          <Setting id="editor-settings"><button type="button" className="cx-general-link-row" onClick={() => onNavigateCategory?.('editor')}><span><strong>Editor e diffs</strong><small>Fonte, tema, indentação, quebra de linha e comparação de alterações.</small></span><ArrowRight size={16} /></button></Setting>
        </div>
      </section>

      <section className="cx-general-section" aria-labelledby="general-updates-title">
        <div className="cx-general-section-heading"><div className="cx-general-section-icon"><Bell size={17} /></div><div><h2 id="general-updates-title">Atualizações</h2><p>Verifique e configure as atualizações da Cactos IDE.</p></div></div>
        <div className="cx-general-panel"><Setting id="updates-settings"><button type="button" className="cx-general-link-row" onClick={() => onNavigateCategory?.('updates')}><span><strong>Atualizações do aplicativo</strong><small>Verificação, instalação, canal e atraso de atualização.</small></span><ArrowRight size={16} /></button></Setting></div>
      </section>

      <section className="cx-general-section" aria-labelledby="general-maintenance-title">
        <div className="cx-general-section-heading">
          <div className="cx-general-section-icon"><Code2 size={17} /></div>
          <div><h2 id="general-maintenance-title">Manutenção</h2><p>Restaure as preferências deste dispositivo sem alterar seus projetos ou credenciais.</p></div>
        </div>
        <div className="cx-general-panel">
          <Setting id="reset-preferences">
            <div className="settings-setting-row">
              <div><div className="settings-setting-title">Preferências padrão</div><p className="settings-setting-description">Redefine as opções visuais e de comportamento da Cactos neste dispositivo.</p></div>
              <button type="button" className="settings-reset-button" onClick={reset}>Restaurar padrões</button>
            </div>
          </Setting>
        </div>
      </section>
    </div>
  );
}

function EditorCategory({ preferences, update }: CategoryContext) {
  return <EditorSettings preferences={preferences} update={update} />;
}

/** Valida a pasta no backend antes de gravar, para o terminal global nunca abrir em um caminho inexistente. */
function GlobalCwdRow({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [state, setState] = useState<{ kind: 'idle' | 'checking' | 'ok' | 'error'; text?: string }>({ kind: 'idle' });
  useEffect(() => setDraft(value), [value]);
  const commit = async () => {
    const next = draft.trim();
    if (next === value) return;
    if (!next) {
      onChange('');
      setState({ kind: 'ok', text: 'Usando a pasta do usuário.' });
      return;
    }
    setState({ kind: 'checking' });
    try {
      await listDirectory(next, '');
      onChange(next);
      setState({ kind: 'ok', text: 'Salvo. Vale na próxima vez que o terminal global for aberto.' });
    } catch (caught) {
      setState({ kind: 'error', text: runtimeErrorMessage(caught, 'A pasta não existe ou não é acessível.') });
    }
  };
  return (
    <div className="settings-setting-row">
      <div>
        <div className="settings-setting-title">Diretório inicial do terminal global</div>
        <p className="settings-setting-description">Pasta em que o terminal flutuante abre. Deixe vazio para usar a pasta do usuário. Não afeta terminais de projetos.</p>
        {state.kind === 'error' && <p role="alert" className="cx-form-error">{state.text}</p>}
        {state.kind === 'ok' && <p role="status" className="settings-setting-description">{state.text}</p>}
      </div>
      <input
        aria-label="Diretório inicial do terminal global"
        className="settings-select"
        placeholder="Pasta do usuário"
        value={draft}
        disabled={state.kind === 'checking'}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => { if (event.key === 'Enter') void commit(); }}
      />
    </div>
  );
}

function TerminalCategory({ preferences, update }: CategoryContext) {
  return (
    <div className="cx-terminal-settings">
      <section className="cx-terminal-section cx-terminal-theme-section" aria-labelledby="terminal-theme-title">
        <header className="cx-terminal-section-header"><span className="cx-terminal-section-icon"><Palette size={17} /></span><div><h2 id="terminal-theme-title">Tema do terminal</h2><p>Escolha uma paleta e confira a prévia antes de continuar.</p></div></header>
        <Setting id="terminal-theme"><TerminalThemeSettings preferences={preferences} update={update} /></Setting>
      </section>
      <section className="cx-terminal-section" aria-labelledby="terminal-type-title">
        <header className="cx-terminal-section-header"><span className="cx-terminal-section-icon"><TextCursorInput size={17} /></span><div><h2 id="terminal-type-title">Tipografia</h2><p>Ajuste a leitura e o espaçamento do texto no terminal.</p></div></header>
        <div className="cx-terminal-panel">
          <Setting id="terminal-font"><SelectRow title="Fonte do terminal" value={preferences.terminalFont} options={FONTS} onChange={(value) => update('terminalFont', value)} /></Setting>
          <Setting id="terminal-size"><SelectRow title="Tamanho da fonte" value={String(preferences.terminalFontSize)} options={['10', '11', '12', '13', '14', '16', '18']} onChange={(value) => update('terminalFontSize', Number(value))} /></Setting>
          <Setting id="terminal-line-height"><SelectRow title="Altura da linha" value={String(preferences.terminalLineHeight)} options={['1', '1.15', '1.25', '1.4', '1.6']} onChange={(value) => update('terminalLineHeight', Number(value))} /></Setting>
        </div>
      </section>
      <section className="cx-terminal-section" aria-labelledby="terminal-behavior-title">
        <header className="cx-terminal-section-header"><span className="cx-terminal-section-icon"><SlidersHorizontal size={17} /></span><div><h2 id="terminal-behavior-title">Comportamento</h2><p>Personalize o cursor, o histórico e o diretório inicial.</p></div></header>
        <div className="cx-terminal-panel">
          <Setting id="terminal-cursor"><SwitchRow title="Cursor piscante" description="Exibe o cursor em movimento enquanto o terminal está ativo." checked={preferences.terminalCursorBlink} onChange={(value) => update('terminalCursorBlink', value)} /></Setting>
          <Setting id="terminal-scrollback"><SelectRow title="Histórico do terminal" description="Quantidade de linhas mantidas para rolagem." value={String(preferences.scrollback)} options={['1000', '5000', '10000', '20000', '50000']} onChange={(value) => update('scrollback', Number(value))} /></Setting>
          <Setting id="terminal-global-cwd"><GlobalCwdRow value={preferences.globalTerminalCwd} onChange={(value) => update('globalTerminalCwd', value)} /></Setting>
          <Setting id="terminal-shell"><div className="settings-setting-row"><div><div className="settings-setting-title">Shell padrão</div><p className="settings-setting-description">Usa o shell configurado no sistema ({desktopOs === 'windows' ? 'ComSpec/PowerShell' : '$SHELL'}).</p></div><span className="cx-menu-badge">Do sistema</span></div></Setting>
        </div>
      </section>
    </div>
  );
}

function ProjectsCategory() {
  const [options, setOptions] = useState<WorkspaceOptions>(loadWorkspaceOptions);
  const updateOptions = (patch: Partial<WorkspaceOptions>) => setOptions((current) => {
    const next = { ...current, ...patch };
    saveWorkspaceOptions(next);
    window.dispatchEvent(new Event('cactos-ide:workspace-options'));
    return next;
  });
  return (
    <div className="cx-general-settings">
      <section className="cx-general-section"><div className="cx-general-section-heading"><div className="cx-general-section-icon"><FolderOpen size={17} /></div><div><h2>Organização dos projetos</h2><p>Controle a lista de projetos e worktrees exibida na barra lateral.</p></div></div>
        <div className="cx-general-panel">
          <Setting id="project-order"><SelectRow title="Ordenar worktrees" value={options.sortBy} options={['agent-activity', 'recent', 'name']} labels={['Atividade do agente', 'Mais recentes', 'Nome']} onChange={(value) => updateOptions({ sortBy: value as WorkspaceOptions['sortBy'] })} /></Setting>
          <Setting id="project-group"><SelectRow title="Agrupar worktrees" value={options.groupBy} options={['project', 'status', 'none']} labels={['Por projeto', 'Por atividade', 'Sem agrupamento']} onChange={(value) => updateOptions({ groupBy: value as WorkspaceOptions['groupBy'] })} /></Setting>
          <Setting id="hide-default-branch"><SwitchRow title="Ocultar branch principal" description="Remove o worktree principal dos cartões da sidebar." checked={options.hideDefaultBranch} onChange={(value) => updateOptions({ hideDefaultBranch: value })} /></Setting>
          <Setting id="hide-detached-head"><SwitchRow title="Ocultar worktrees sem branch" description="Esconde worktrees em estado HEAD desanexado." checked={options.hideDetachedHead} onChange={(value) => updateOptions({ hideDetachedHead: value })} /></Setting>
          <Setting id="sidebar-layout"><div className="settings-setting-row"><div><div className="settings-setting-title">Layout dos cartões</div><p className="settings-setting-description">Escolha a densidade das informações exibidas em cada projeto.</p></div><select aria-label="Layout dos cartões" className="settings-select" value={options.layout} onChange={(event) => updateOptions({ layout: event.target.value as WorkspaceOptions['layout'] })}><option value="detailed">Detalhado</option><option value="compact">Compacto</option></select></div></Setting>
          <Setting id="reset-project-options"><div className="settings-setting-row"><div><div className="settings-setting-title">Restaurar opções</div><p className="settings-setting-description">Volta à organização padrão da lista de projetos.</p></div><button type="button" className="settings-reset-button" onClick={() => { saveWorkspaceOptions(DEFAULT_WORKSPACE_OPTIONS); setOptions(DEFAULT_WORKSPACE_OPTIONS); window.dispatchEvent(new Event('cactos-ide:workspace-options-reset')); }}>Restaurar padrão</button></div></Setting>
        </div>
      </section>
    </div>
  );
}

function AgentsCategory(ctx: CategoryContext) {
  return (
    <Setting id="agents-center">
      <AgentsCenter
        hostId={ctx.hostId}
        sshConnections={ctx.sshConnections}
        onRunAgentLogin={ctx.onRunAgentLogin}
        advancedExtra={<div id="agent-sandbox" data-setting-id="agent-sandbox"><AgentPermissionRow value={ctx.preferences.agentSandbox} onChange={(value) => ctx.update('agentSandbox', value)} /></div>}
      />
    </Setting>
  );
}

/** Permissão padrão das NOVAS conversas. Subir para escrita exige confirmação explícita; o padrão seguro é somente leitura. */
function AgentPermissionRow({ value, onChange }: { value: Preferences['agentSandbox']; onChange: (value: Preferences['agentSandbox']) => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="settings-setting-row">
      <div>
        <div className="settings-setting-title">Permissão padrão das novas conversas</div>
        <p className="settings-setting-description">Somente leitura: o agente consulta e sugere, sem alterar arquivos. Escrita no projeto: ele pode criar e modificar arquivos após você aprovar o início da sessão no chat. Conversas já existentes mantêm a permissão com que foram criadas.</p>
      </div>
      <SegmentedControl<Preferences['agentSandbox']> label="Permissão padrão" value={value} onChange={(next) => (next === 'workspace-write' ? setConfirming(true) : onChange('read-only'))} options={[{ id: 'read-only', label: 'Somente leitura' }, { id: 'workspace-write', label: 'Escrita no projeto' }]} />
      <ConfirmDialog open={confirming} title="Permitir escrita no projeto?" description="Novas conversas poderão criar e modificar arquivos do projeto após sua aprovação no chat. Você pode voltar para somente leitura a qualquer momento aqui. Revise as mudanças no painel Git." confirmLabel="Permitir escrita" destructive onConfirm={() => { onChange('workspace-write'); setConfirming(false); }} onCancel={() => setConfirming(false)} />
    </div>
  );
}

function GithubStatus(ctx: CategoryContext) {
  const [status, setStatus] = useState<GitHubAuthStatus | null>(null);
  const path = hostProjectPath(ctx);
  useEffect(() => {
    let cancelled = false;
    setStatus(null);
    if (!path) { setStatus({ installed: false, authenticated: false, user: null }); return; }
    void githubAuthStatus(path).then((value) => !cancelled && setStatus(value)).catch(() => !cancelled && setStatus({ installed: false, authenticated: false, user: null }));
    return () => { cancelled = true; };
  }, [path]);
  const text = !status ? 'Verificando…' : !status.installed ? 'GitHub CLI (gh) não encontrado neste host.' : status.authenticated ? `Autenticado${status.user ? ` como ${status.user}` : ''}.` : 'gh instalado, mas sem login. Execute gh auth login no terminal.';
  return (
    <Setting id="github-auth">
      <div className="settings-setting-row"><div><div className="settings-setting-title">GitHub CLI</div><p className="settings-setting-description">{ctx.hostId === 'local' && !ctx.projectPath ? 'Abra um projeto para verificar a autenticação.' : text}</p></div></div>
    </Setting>
  );
}

function AccountsCategory(ctx: CategoryContext) {
  return <AccountsCenter projectPath={ctx.hostId === 'local' ? ctx.projectPath : `ssh://${ctx.hostId}/`} onRunAgentLogin={ctx.onRunAgentLogin} onOpenAgent={ctx.onOpenAgent} />;
}

function CanvasCategory({ preferences, update }: CategoryContext) {
  return (
    <>
      <Setting id="canvas-snap"><SwitchRow title="Encaixar à grade" checked={preferences.snapToGrid} onChange={(value) => update('snapToGrid', value)} /></Setting>
      <Setting id="canvas-minimap"><SwitchRow title="Minimapa" checked={preferences.minimap} onChange={(value) => update('minimap', value)} /></Setting>
      <p className="settings-help">As alterações do canvas ficam salvas por workspace.</p>
    </>
  );
}

function ChatCategory({ preferences, update }: CategoryContext) {
  return (
    <>
    <Setting id="chat-enter"><SwitchRow title="Enter envia a mensagem" description="Ligado: Enter envia e Shift+Enter quebra a linha. Desligado: use ⌘/Ctrl+Enter para enviar." checked={preferences.chatEnterSends} onChange={(value) => update('chatEnterSends', value)} /></Setting>
    <Setting id="chat-info">
      <div className="settings-setting-row"><div><div className="settings-setting-title">Conversas e agentes</div><p className="settings-setting-description">Cada aba de Chat é uma instância independente ligada ao projeto/worktree em que foi aberta. Histórico, streaming e cancelamento seguem o agente escolhido na conversa.</p></div></div>
    </Setting>
    </>
  );
}

function GitCategory(ctx: CategoryContext) {
  return (
    <>
      <GithubStatus {...ctx} />
      <Setting id="github-avatars">
        <SwitchRow title="Avatares de repositórios GitHub" description="Busca a imagem pública do owner (usuário ou organização) do remote origin em avatars.githubusercontent.com. Revela somente o nome do owner ao GitHub; sem remote ou desligado, a sidebar mostra iniciais." checked={ctx.preferences.githubAvatars} onChange={(value) => ctx.update('githubAvatars', value)} />
      </Setting>
    </>
  );
}

function NotificationsCategory() {
  const active = useTenancyStore((state) => state.active);
  const revision = useTenancyStore((state) => state.revision);
  const [tenantId, setTenantId] = useState('personal');
  const [entries, setEntries] = useState<NotificationEntry[]>([]);
  const [prefs, setPrefs] = useState<NotificationPref[]>([]);
  const [filter, setFilter] = useState('all');
  const [message, setMessage] = useState('');
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    if (!isTauriRuntime) return;
    let cancelled = false;
    void activeTenant().then((tenant) => { if (!cancelled) setTenantId(tenant.id); }).catch((error: unknown) => { if (!cancelled) setMessage(runtimeErrorMessage(error, 'Não foi possível identificar o espaço atual.')); });
    return () => { cancelled = true; };
  }, [active?.id, revision]);
  useEffect(() => {
    if (!isTauriRuntime) return;
    let cancelled = false;
    setPrefsLoaded(false);
    const refresh = () => {
      void Promise.all([notifications.list(tenantId), notifications.prefs(tenantId)])
        .then(([nextEntries, nextPrefs]) => { if (!cancelled) { setEntries(nextEntries); setPrefs(nextPrefs); setPrefsLoaded(true); setMessage(''); } })
        .catch((error: unknown) => { if (!cancelled) setMessage(runtimeErrorMessage(error, 'Não foi possível carregar as notificações.')); });
    };
    refresh();
    let cleanup: (() => void) | undefined;
    void listen('notification-created', refresh).then((unlisten) => { if (cancelled) unlisten(); else cleanup = unlisten; });
    return () => { cancelled = true; cleanup?.(); };
  }, [tenantId]);
  const visible = entries.filter((entry) => filter === 'all' || entry.kind === filter);
  const unread = entries.filter((entry) => !entry.readAt).length;
  const openEntry = (entry: NotificationEntry) => {
    void notifications.markRead(entry.id).then(async () => {
      setEntries((current) => current.map((item) => item.id === entry.id ? { ...item, readAt: new Date().toISOString() } : item));
      await emit('notification-open', entry);
    }).catch((error: unknown) => setMessage(runtimeErrorMessage(error, 'Não foi possível abrir esta notificação.')));
  };
  const refreshPrefs = async () => {
    try { setPrefs(await notifications.prefs(tenantId)); }
    catch (error) { setMessage(runtimeErrorMessage(error, 'Não foi possível atualizar as preferências.')); }
  };
  const toggle = async (pref: NotificationPref, enabled: boolean) => {
    setSaving(pref.event);
    setMessage('');
    setPrefs((current) => current.map((item) => item.event === pref.event ? { ...item, enabled } : item));
    try {
      await notifications.set(tenantId, pref.event, enabled);
      setMessage('Preferência salva neste espaço.');
    } catch (error) {
      setMessage(runtimeErrorMessage(error, 'Não foi possível salvar esta preferência.'));
      await refreshPrefs();
    } finally { setSaving(null); }
  };
  const toggleAll = async (enabled: boolean) => {
    setSaving('all');
    setMessage('');
    setPrefs((current) => current.map((item) => ({ ...item, enabled })));
    try {
      await Promise.all(prefs.map((item) => notifications.set(tenantId, item.event, enabled)));
      setMessage(enabled ? 'Notificações ativadas neste espaço.' : 'Notificações desativadas neste espaço.');
    } catch (error) {
      setMessage(runtimeErrorMessage(error, 'Não foi possível atualizar as notificações.'));
      await refreshPrefs();
    } finally { setSaving(null); }
  };
  const sendTest = async () => {
    setTesting(true);
    setMessage('');
    try {
      await notifications.sendTest();
      setMessage('Teste agendado para a Central de Notificações. Se não aparecer, confira o resumo de notificações e o modo Foco do macOS.');
    } catch (error) {
      setMessage(runtimeErrorMessage(error, 'O sistema não aceitou a notificação de teste.'));
    } finally { setTesting(false); }
  };
  const allEnabled = prefsLoaded && prefs.length > 0 && prefs.every((pref) => pref.enabled);
  return (
    <>
      <Setting id="notifications-info">
        <div className="cx-notifications-header">
          <div className="cx-notifications-heading-icon"><BellRing size={18} aria-hidden /></div>
          <div><div className="settings-setting-title">Notificações do computador</div><p className="settings-setting-description">Receba avisos do Cactos IDE na central de notificações do sistema, mesmo quando o app estiver em segundo plano.</p></div>
          <button type="button" className="settings-reset-button cx-notification-test" disabled={!isTauriRuntime || testing} onClick={() => void sendTest()}>
            {testing ? <Loader2 size={14} className="cx-spin" aria-hidden /> : <Bell size={14} aria-hidden />}
            {testing ? 'Enviando…' : 'Enviar teste'}
          </button>
        </div>
        {!isTauriRuntime && <p role="status" className="cx-notification-message">Notificações do sistema estão disponíveis no aplicativo desktop.</p>}
        {isTauriRuntime && <div className="cx-notification-system-help">
          <span>Se o teste não aparecer, confira se o Cactos IDE está autorizado nas notificações do computador.</span>
          {(desktopOs === 'macos' || desktopOs === 'windows') && <button type="button" className="settings-reset-button" onClick={() => void openSystemNotificationSettings().catch((error: unknown) => setMessage(runtimeErrorMessage(error, 'Não foi possível abrir as configurações do sistema.')))}>Abrir configurações do sistema</button>}
        </div>}
        {message && <p role="status" className="cx-notification-message">{message}</p>}
        <SwitchRow
          title="Ativar notificações neste espaço"
          description="Controla todos os tipos de notificação abaixo."
          checked={allEnabled}
          disabled={!isTauriRuntime || !prefsLoaded || saving !== null}
          onChange={(enabled) => void toggleAll(enabled)}
        />
        <div className="cx-notification-options">
          {prefs.map((pref) => (
            <SwitchRow
              key={pref.event}
              title={NOTIFICATION_LABELS[pref.event] ?? pref.event}
              checked={pref.enabled}
              disabled={!isTauriRuntime || !prefsLoaded || saving !== null}
              onChange={(enabled) => void toggle(pref, enabled)}
              compact
            />
          ))}
          {isTauriRuntime && !prefsLoaded && <p className="settings-setting-description">Carregando preferências de notificação…</p>}
        </div>
      </Setting>
      <Setting id="notifications-history">
        <div className="settings-setting-row"><div className="settings-setting-title">Central de notificações · {unread} não lidas</div><select aria-label="Filtrar notificações" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">Todos os tipos</option>{Object.entries(NOTIFICATION_LABELS).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></div>
        {visible.length === 0 && <p className="settings-setting-description">Nenhuma notificação neste espaço.</p>}
        <ul className="cx-search-results">{visible.map((entry) => <li key={entry.id}><button type="button" onClick={() => openEntry(entry)}><strong>{entry.readAt ? '' : '● '}{entry.title}</strong><span>{entry.agent ? `${entry.agent} · ` : ''}{entry.body}</span><span>{new Date(entry.createdAt).toLocaleString('pt-BR')}</span></button></li>)}</ul>
      </Setting>
    </>
  );
}

function PrivacyCategory({ preferences, update }: CategoryContext) {
  return (
    <>
      <Setting id="telemetry"><SwitchRow title="Telemetria mínima e opcional" description="Envia somente eventos agregados de adoção e saúde, como abertura, uso ativo e onboarding concluído. Nunca envia código, prompts, chats, comandos, arquivos, saída de terminal, tokens ou chaves." checked={preferences.telemetryConsent} onChange={(value) => update('telemetryConsent', value)} /></Setting>
      <Setting id="vscode-import"><VscodeImportSettings preferences={preferences} update={update} /></Setting>
      <p className="settings-help">Avatares do GitHub são controlados em Git e GitHub. Projetos e sessões ficam no banco local da IDE.</p>
    </>
  );
}

function AboutCategory() {
  const [info, setInfo] = useState<{ version: string | null; os: string; arch: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([getAppUpdateInfo().catch(() => null), getPlatformInfo()]).then(([app, platform]) => !cancelled && setInfo({ version: app?.version ?? null, os: platform.os, arch: platform.architecture }));
    return () => { cancelled = true; };
  }, []);
  return (
    <>
      <section className="cx-about-hero" aria-labelledby="cx-about-title">
        <div className="cx-about-brand">
          <img src="/brand/cactos-mark-green.png" alt="" />
          <div>
            <div className="cx-about-eyebrow">SUA IDE PARA CRIAR</div>
            <h2 id="cx-about-title">Cactos IDE</h2>
            <span className="cx-chip cx-chip--muted">{info ? `Versão ${info.version ?? 'não identificada'}` : 'Carregando versão…'}</span>
          </div>
        </div>
        <p className="cx-about-copy">Um espaço de trabalho para tirar ideias do papel e transformá-las em software. Reúna seus projetos, escreva código, use agentes de IA e acompanhe tudo em um só lugar.</p>
        <div className="cx-about-pillars">
          <div><Code2 size={17} aria-hidden /><span><strong>Seu código</strong><small>Projetos e ferramentas no mesmo espaço</small></span></div>
          <div><Sparkles size={17} aria-hidden /><span><strong>Agentes de IA</strong><small>Assistência integrada ao seu fluxo</small></span></div>
          <div><ShieldCheck size={17} aria-hidden /><span><strong>Controle local</strong><small>Diagnósticos executados no seu computador</small></span></div>
        </div>
        <div className="cx-about-footer">
          <span>{info ? `${info.os} · ${info.arch}` : 'Detectando plataforma…'}</span>
          <nav className="cx-about-links" aria-label="Links do Cactos IDE">
            <button type="button" className="settings-reset-button" onClick={() => void openAppLink('https://cactoside.vercel.app/')}><Globe2 size={14} aria-hidden /> Site <ArrowUpRight size={13} aria-hidden /></button>
            <button type="button" className="settings-reset-button" onClick={() => void openAppLink('https://www.instagram.com/cactoside.ai/')}><Instagram size={14} aria-hidden /> @cactoside.ai <ArrowUpRight size={13} aria-hidden /></button>
          </nav>
        </div>
      </section>
    </>
  );
}

export const CATEGORY_RENDERERS: Record<SettingsCategoryId, (ctx: CategoryContext) => ReactNode> = {
  general: (ctx) => <GeneralCategory {...ctx} />,
  appearance: ({ preferences, update }) => <AppearanceSettings preferences={preferences} update={update} />,
  editor: (ctx) => <EditorCategory {...ctx} />,
  terminal: (ctx) => <TerminalCategory {...ctx} />,
  shortcuts: () => <Setting id="shortcuts-list"><KeyboardShortcuts /></Setting>,
  projects: () => <ProjectsCategory />,
  agents: (ctx) => <AgentsCategory {...ctx} />,
  accounts: (ctx) => <AccountsCategory {...ctx} />,
  media: () => <Setting id="media-mic"><MediaSettingsPanel /></Setting>,
  mcp: (ctx) => <Setting id="mcp-hub"><McpHub sshConnections={ctx.sshConnections} projectPath={ctx.projectPath ?? null} /></Setting>,
  canvas: (ctx) => <CanvasCategory {...ctx} />,
  chat: (ctx) => <ChatCategory {...ctx} />,
  remote: ({ onOpenSshTerminal, onSshProjectCreated }) => <Setting id="ssh"><SshPanel onOpenTerminal={onOpenSshTerminal} onProjectCreated={onSshProjectCreated} /></Setting>,
  git: (ctx) => <GitCategory {...ctx} />,
  notifications: () => <NotificationsCategory />,
  privacy: (ctx) => <PrivacyCategory {...ctx} />,
  updates: ({ dirtyFileCount }) => <Setting id="updater"><UpdaterSettings dirtyFileCount={dirtyFileCount} /></Setting>,
  about: () => <AboutCategory />,
};
