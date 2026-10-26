import { useContext, useEffect, useState, type ReactNode } from 'react';
import { Bell } from 'lucide-react';
import type { AgentAdapterInfo, Project, SshConnection } from '@cactos-ide/shared-types';
import { CactosAuthContext } from '../AuthGate';
import { SshPanel } from '../SshPanel';
import { EmptyState } from '../shared/EmptyState';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { AgentAvatar } from '../chat/AgentAvatar';
import { Badge, SegmentedControl } from '../ui/Controls';
import { cactosAuthConfigured } from '../../lib/auth-client';
import { getAppUpdateInfo } from '../../lib/updater';
import { getPlatformInfo, listDirectory, detectAgents, detectRemoteAgents, githubAuthStatus, isTauriRuntime, runtimeErrorMessage, type GitHubAuthStatus } from '../../lib/runtime';
import { DEFAULT_WORKSPACE_OPTIONS, saveWorkspaceOptions } from '../../lib/workspace-options';
import { desktopOs } from '../../lib/platform';
import { AppearanceSettings, EnvironmentSettings, IntegrationsSettings, SelectRow, SwitchRow, UpdaterSettings, VscodeImportSettings } from './SettingsSections';
import type { Preferences } from './preferences';
import { KeyboardShortcuts } from './KeyboardShortcuts';
import { useStartupStore } from '../../startup/startup-store';
import { TerminalThemeSettings } from './TerminalThemeSettings';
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
  onOpenAgentsRoom?: () => void;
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
  return (
    <>
      <Setting id="editor-font"><SelectRow title="Fonte" value={preferences.editorFont} options={FONTS} onChange={(value) => update('editorFont', value)} /></Setting>
      <Setting id="editor-size"><SelectRow title="Tamanho da fonte" value={String(preferences.editorFontSize)} options={['11', '12', '13', '14', '15', '16']} onChange={(value) => update('editorFontSize', Number(value))} /></Setting>
      <Setting id="tab-size"><SelectRow title="Tamanho da tabulação" value={String(preferences.tabSize)} options={['2', '4', '8']} onChange={(value) => update('tabSize', Number(value))} /></Setting>
      <Setting id="word-wrap"><SwitchRow title="Quebra de linha" checked={preferences.wordWrap} onChange={(value) => update('wordWrap', value)} /></Setting>
      <Setting id="ligatures"><SwitchRow title="Ligaduras" checked={preferences.ligatures} onChange={(value) => update('ligatures', value)} /></Setting>
    </>
  );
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
  const [agents, setAgents] = useState<AgentAdapterInfo[] | null>(null);
  const [error, setError] = useState('');
  const path = hostProjectPath(ctx);
  useEffect(() => {
    let cancelled = false;
    setAgents(null);
    setError('');
    if (!isTauriRuntime) { setAgents([]); return; }
    const detect = ctx.hostId === 'local' ? detectAgents(path) : path ? detectRemoteAgents(path) : Promise.resolve([]);
    void detect.then((list) => !cancelled && setAgents(list)).catch((caught) => { if (!cancelled) { setError(runtimeErrorMessage(caught, 'Não foi possível detectar os agentes neste host.')); setAgents([]); } });
    return () => { cancelled = true; };
  }, [ctx.hostId, path]);
  return (
    <>
    <Setting id="agent-sandbox"><AgentPermissionRow value={ctx.preferences.agentSandbox} onChange={(value) => ctx.update('agentSandbox', value)} /></Setting>
    <Setting id="agents-detected">
      {ctx.onOpenAgentsRoom && <div className="settings-setting-row"><div><div className="settings-setting-title">Sala de agentes</div><p className="settings-setting-description">Sessões, permissões, mensagens entre agentes e contexto compartilhado.</p></div><button type="button" className="settings-reset-button" onClick={ctx.onOpenAgentsRoom}>Abrir</button></div>}
      {agents === null && <p className="cx-hint">Detectando agentes…</p>}
      {error && <p role="alert" className="cx-form-error">{error}</p>}
      {agents?.length === 0 && !error && <EmptyState title="Nenhum agente detectado" description={isTauriRuntime ? 'Instale Codex, Claude Code ou Gemini CLI neste host.' : 'A detecção exige a janela desktop.'} />}
      {agents?.map((agent) => (
        <div key={agent.id} className="settings-setting-row settings-agent-row">
          <AgentAvatar agentId={agent.id} size={30} />
          <div className="settings-agent-copy">
            <div className="settings-setting-title">{agent.displayName} <Badge tone={agent.installed ? 'success' : 'neutral'}>{agent.installed ? 'Detectado' : 'Não instalado'}</Badge></div>
            <p className="settings-setting-description">
              CLI <code>{agent.executable}</code>{agent.version ? ` · ${agent.version}` : ''} · fornecedor {agent.provider} · {agent.executionContext === 'remote' ? 'host remoto' : 'este computador'}
            </p>
            <p className="settings-setting-description">
              {agent.installed ? (agent.authenticationStatus === 'authenticated' ? 'Conta autenticada.' : agent.authenticationStatus === 'unauthenticated' ? 'CLI sem login: autentique-a no terminal.' : 'Autenticação não verificada pela Cactos; modelo e conexão são controlados pela própria CLI.') : `Não encontrado no PATH (${agent.executable}). Instale a CLI para habilitá-la.`}
            </p>
          </div>
        </div>
      ))}
    </Setting>
    </>
  );
}

/** Permissão padrão das NOVAS conversas. Subir para escrita exige confirmação explícita; o padrão seguro é somente leitura. */
function AgentPermissionRow({ value, onChange }: { value: Preferences['agentSandbox']; onChange: (value: Preferences['agentSandbox']) => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="settings-setting-row">
      <div>
        <div className="settings-setting-title">Permissão padrão das novas conversas</div>
        <p className="settings-setting-description">Somente leitura: o agente consulta e sugere, sem alterar arquivos. Escrita no projeto: ele pode criar e modificar arquivos da pasta do projeto. Conversas já existentes mantêm a permissão com que foram criadas.</p>
      </div>
      <SegmentedControl<Preferences['agentSandbox']> label="Permissão padrão" value={value} onChange={(next) => (next === 'workspace-write' ? setConfirming(true) : onChange('read-only'))} options={[{ id: 'read-only', label: 'Somente leitura' }, { id: 'workspace-write', label: 'Escrita no projeto' }]} />
      <ConfirmDialog open={confirming} title="Permitir escrita no projeto?" description="Novas conversas poderão criar e modificar arquivos do projeto sem pedir permissão a cada alteração. Você pode voltar para somente leitura a qualquer momento aqui. Revise as mudanças no painel Git." confirmLabel="Permitir escrita" destructive onConfirm={() => { onChange('workspace-write'); setConfirming(false); }} onCancel={() => setConfirming(false)} />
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
  const user = useContext(CactosAuthContext);
  return (
    <>
      <Setting id="account">
        <div className="settings-setting-row">
          <div>
            <div className="settings-setting-title">Conta Cactos</div>
            <p className="settings-setting-description">{user ? `${user.name} · ${user.email}${user.emailVerified ? '' : ' (e-mail não verificado)'}` : cactosAuthConfigured ? 'Nenhuma sessão ativa.' : 'Modo local: a IDE roda sem login Cactos.'}</p>
            <p className="settings-setting-description">A foto do perfil só é exibida quando a API da conta fornecer uma URL https; hoje ela não fornece, então o avatar usa iniciais.</p>
          </div>
        </div>
      </Setting>
      <GithubStatus {...ctx} />
    </>
  );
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
  return (
    <Setting id="notifications-info">
      <EmptyState icon={<Bell size={18} />} title="Sem fontes de notificação" description="A Cactos ainda não emite notificações de sistema. Quando houver, as opções aparecerão aqui." />
    </Setting>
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

