import { useEffect, useState, type ReactNode } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { notifications, NOTIFICATION_LABELS, activeTenant, type NotificationEntry, type NotificationPref } from '../../lib/tenancy';
import { useTenancyStore } from '../../stores/tenancy-store';
import { isTauriRuntime } from '../../lib/runtime';
import type { Project, SshConnection } from '@cactos-ide/shared-types';
import { SshPanel } from '../SshPanel';
import { EmptyState } from '../shared/EmptyState';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { SegmentedControl } from '../ui/Controls';
import { getAppUpdateInfo } from '../../lib/updater';
import { getPlatformInfo, listDirectory, githubAuthStatus, runtimeErrorMessage, type GitHubAuthStatus } from '../../lib/runtime';
import { DEFAULT_WORKSPACE_OPTIONS, saveWorkspaceOptions } from '../../lib/workspace-options';
import { desktopOs } from '../../lib/platform';
import { AppearanceSettings, EnvironmentSettings, IntegrationsSettings, SelectRow, SwitchRow, UpdaterSettings, VscodeImportSettings } from './SettingsSections';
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
};

/** Marca o bloco para que a busca do painel possa rolar até ele e destacá-lo. */
export function Setting({ id, children }: { id: string; children: ReactNode }) {
  return <div className="settings-entry" data-setting-id={id}>{children}</div>;
}

const FONTS = ['Geist Mono', 'SF Mono', 'JetBrains Mono', 'Menlo'];
const hostProjectPath = (ctx: CategoryContext) => (ctx.hostId === 'local' ? ctx.projectPath : `ssh://${ctx.hostId}/`);

function GeneralCategory({ preferences, update, reset, dirtyFileCount }: CategoryContext) {
  const startReview = useStartupStore((state) => state.startReview);
  const reopenPersonalization = useStartupStore((state) => state.reopenPersonalization);
  return (
    <>
      <Setting id="review-onboarding">
        <div className="settings-setting-row">
          <div><div className="settings-setting-title">Rever introdução e personalização</div><p className="settings-setting-description">Reabre o assistente de cinco etapas (agentes, Git/GitHub, integrações) ou a personalização de aparência, editor e terminal. Suas escolhas atuais são mantidas.</p></div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="settings-reset-button" disabled={dirtyFileCount > 0} onClick={startReview}>Rever introdução</button>
            <button type="button" className="settings-reset-button" disabled={dirtyFileCount > 0} onClick={reopenPersonalization}>Personalizar IDE</button>
          </div>
          {dirtyFileCount > 0 && <p className="settings-setting-description">Salve os arquivos abertos antes: os assistentes ocupam a tela inteira.</p>}
        </div>
      </Setting>
      <Setting id="confirm-close-terminal">
        <SwitchRow title="Confirmar antes de fechar terminais em execução" description="Pergunta antes de interromper uma sessão de terminal ativa ao fechar a aba. A Cactos não distingue o processo em primeiro plano: a confirmação vale para qualquer sessão viva." checked={preferences.confirmCloseRunningTerminal} onChange={(value) => update('confirmCloseRunningTerminal', value)} />
      </Setting>
      <Setting id="reset-preferences">
        <div className="settings-setting-row">
          <div><div className="settings-setting-title">Restaurar preferências padrão</div><p className="settings-setting-description">Redefine somente as preferências visuais e de comportamento deste dispositivo. Projetos, sessões e credenciais não são afetados.</p></div>
          <button type="button" className="settings-reset-button" onClick={reset}>Restaurar</button>
        </div>
      </Setting>
    </>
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
    <>
      <Setting id="terminal-theme"><TerminalThemeSettings preferences={preferences} update={update} /></Setting>
      <Setting id="terminal-font"><SelectRow title="Fonte do terminal" value={preferences.terminalFont} options={FONTS} onChange={(value) => update('terminalFont', value)} /></Setting>
      <Setting id="terminal-size"><SelectRow title="Tamanho da fonte do terminal" value={String(preferences.terminalFontSize)} options={['10', '11', '12', '13', '14', '16', '18']} onChange={(value) => update('terminalFontSize', Number(value))} /></Setting>
      <Setting id="terminal-line-height"><SelectRow title="Altura da linha do terminal" value={String(preferences.terminalLineHeight)} options={['1', '1.15', '1.25', '1.4', '1.6']} onChange={(value) => update('terminalLineHeight', Number(value))} /></Setting>
      <Setting id="terminal-cursor"><SwitchRow title="Cursor piscante" checked={preferences.terminalCursorBlink} onChange={(value) => update('terminalCursorBlink', value)} /></Setting>
      <Setting id="terminal-scrollback"><SelectRow title="Scrollback do terminal" value={String(preferences.scrollback)} options={['1000', '5000', '10000', '20000', '50000']} onChange={(value) => update('scrollback', Number(value))} /></Setting>
      <Setting id="terminal-global-cwd"><GlobalCwdRow value={preferences.globalTerminalCwd} onChange={(value) => update('globalTerminalCwd', value)} /></Setting>
      <Setting id="terminal-shell">
        <div className="settings-setting-row">
          <div><div className="settings-setting-title">Shell padrão</div><p className="settings-setting-description">O backend abre o shell configurado no sistema ({desktopOs === 'windows' ? 'ComSpec/PowerShell' : '$SHELL'}). A escolha de outro shell ainda não é suportada.</p></div>
          <span className="cx-menu-badge">Indisponível</span>
        </div>
      </Setting>
    </>
  );
}

function ProjectsCategory() {
  return (
    <Setting id="sidebar-layout">
      <div className="settings-setting-row">
        <div><div className="settings-setting-title">Layout dos cartões da sidebar</div><p className="settings-setting-description">Agrupamento, ordenação, filtros e propriedades visíveis ficam em Projetos ▸ Opções do espaço de trabalho (ícone de controles na sidebar) e são salvos neste dispositivo.</p></div>
        <button type="button" className="settings-reset-button" onClick={() => { saveWorkspaceOptions(DEFAULT_WORKSPACE_OPTIONS); window.dispatchEvent(new Event('cactos-ide:workspace-options-reset')); }}>Restaurar padrão</button>
      </div>
    </Setting>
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
  useEffect(() => {
    if (!isTauriRuntime) return;
    let cancelled = false;
    void activeTenant().then((tenant) => { if (!cancelled) setTenantId(tenant.id); }).catch((error: unknown) => { if (!cancelled) setMessage(String(error)); });
    return () => { cancelled = true; };
  }, [active?.id, revision]);
  useEffect(() => {
    if (!isTauriRuntime) return;
    let cancelled = false;
    const refresh = () => {
      void Promise.all([notifications.list(tenantId), notifications.prefs(tenantId)])
        .then(([nextEntries, nextPrefs]) => { if (!cancelled) { setEntries(nextEntries); setPrefs(nextPrefs); } })
        .catch((error: unknown) => { if (!cancelled) setMessage(String(error)); });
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
    }).catch((error: unknown) => setMessage(String(error)));
  };
  const toggle = (pref: NotificationPref) => {
    void notifications.set(tenantId, pref.event, !pref.enabled)
      .then(() => setPrefs((current) => current.map((item) => item.event === pref.event ? { ...item, enabled: !pref.enabled } : item)))
      .catch((error: unknown) => setMessage(String(error)));
  };
  return (
    <>
      <Setting id="notifications-info">
        <div className="settings-setting-row"><div><div className="settings-setting-title">Notificações nativas</div><p className="settings-setting-description">Eventos reais de agentes e fluxos. Avisos comuns não aparecem enquanto a IDE está em foco; aprovações aparecem sempre.</p></div>
          <button type="button" className="settings-reset-button" onClick={() => void notifications.sendTest().then(() => setMessage('Teste enviado; confirme a entrega nas notificações do sistema.')).catch((error: unknown) => setMessage(`Falha no teste: ${String(error)}`))}>Enviar teste</button>
        </div>
        {!isTauriRuntime && <p role="status">Notificações nativas disponíveis apenas no aplicativo desktop.</p>}
        {message && <p role="status">{message}</p>}
        {prefs.map((pref) => <label key={pref.event} className="settings-setting-row"><span>{NOTIFICATION_LABELS[pref.event] ?? pref.event}</span><input type="checkbox" checked={pref.enabled} onChange={() => toggle(pref)} /></label>)}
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

function AboutCategory(ctx: CategoryContext) {
  const [info, setInfo] = useState<{ version: string | null; os: string; arch: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([getAppUpdateInfo().catch(() => null), getPlatformInfo()]).then(([app, platform]) => !cancelled && setInfo({ version: app?.version ?? null, os: platform.os, arch: platform.architecture }));
    return () => { cancelled = true; };
  }, []);
  return (
    <>
      <div className="settings-setting-row"><div><div className="settings-setting-title">Cactos IDE</div><p className="settings-setting-description">{info ? `Versão ${info.version ?? 'não identificada'} · ${info.os} ${info.arch}` : 'Carregando…'}</p></div></div>
      <Setting id="environment">
        {ctx.hostId === 'local' ? <EnvironmentSettings projectPath={ctx.projectPath} /> : <EmptyState title="Diagnóstico remoto indisponível" description="A detecção de ambiente roda apenas no host local." />}
      </Setting>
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
  integrations: ({ onOpenTaskHub }) => <Setting id="task-hub"><IntegrationsSettings onOpenTaskHub={onOpenTaskHub} /></Setting>,
  notifications: () => <NotificationsCategory />,
  privacy: (ctx) => <PrivacyCategory {...ctx} />,
  updates: ({ dirtyFileCount }) => <Setting id="updater"><UpdaterSettings dirtyFileCount={dirtyFileCount} /></Setting>,
  about: (ctx) => <AboutCategory {...ctx} />,
};
