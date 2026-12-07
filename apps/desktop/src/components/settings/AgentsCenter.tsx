import { useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, LogIn, ExternalLink, Loader2, LockKeyhole, Pencil, Plus, RefreshCw, Settings2, ShieldCheck, Trash2, Zap } from 'lucide-react';
import type { SshConnection } from '@cactos-ide/shared-types';
import { AGENT_CATALOG, MAIN_AGENTS, PERMISSION_LABEL, PERMISSION_MODES, TERMINAL_ONLY_AGENT_IDS, modeSupported, type AgentDefinition, type PermissionMode } from '../../lib/agent-catalog';
import { buildAgentCommand } from '../../lib/agent-command';
import { addCustomAgent, effectiveMode, hostSettings, isEnabled, parseExtraArgs, readAgentSettings, removeCustomAgent, resolveDefaultAgent, resolveDefinition, updateAgent, updateCustomAgent, updateHost, useAgentSettings, validExecutable, writeAgentSettings, defaultHostSettings, type CustomAgent, type HostAgentSettings, type IndividualMode } from '../../lib/agent-settings';
import { openAppLink } from '../../lib/app-links';
import { desktopOs } from '../../lib/platform';
import { authLabel, useAgentAuth, type AgentAuthView } from '../../lib/agent-auth';
import { openAgentTabNow } from '../../lib/open-agent-tab';
import { clearAgentExecutableOverride, configureEnvironmentItem, isTauriRuntime, probeExecutable } from '../../lib/runtime';
import { ProviderIcon } from '../../startup/shared/ProviderIcon';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Badge, Switch } from '../ui/Controls';
import { askConfirm } from '../shared/dialogs';
import { CustomAgentDialog } from './CustomAgentDialog';
import { useHostAgents, type HostAgentState } from './use-host-agents';
import { setAgentEnabled } from '../../startup/setup-service';
import { AgentLoginTerminal } from '../../startup/onboarding/AgentLoginTerminal';

type Props = {
  hostId: string;
  sshConnections: SshConnection[];
  /** Abre uma aba de terminal com o comando oficial de login do agente (autenticação interativa pelo PTY). */
  onRunAgentLogin?: (agent: { id: string; name: string; path: string; args: readonly string[] }) => void;
  /** Linha extra da seção avançada (permissão das conversas do Chat). */
  advancedExtra?: React.ReactNode;
};

const OS_LABEL = { macos: 'macOS', windows: 'Windows', linux: 'Linux' } as const;
const currentOs = desktopOs === 'windows' ? 'windows' : desktopOs === 'linux' ? 'linux' : 'macos';

export function AgentsCenter({ hostId, sshConnections, onRunAgentLogin, advancedExtra }: Props) {
  const settings = useAgentSettings();
  const host = hostSettings(settings, hostId);
  const { agents, error, loading, refresh } = useHostAgents(hostId);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirmFull, setConfirmFull] = useState<{ agentId: string | null } | null>(null);
  const local = hostId === 'local';
  const [notice, setNotice] = useState('');
  const [login, setLogin] = useState<{ id: string; name: string } | null>(null);
  const hostName = local ? 'Computador local' : `SSH · ${sshConnections.find((connection) => connection.id === hostId)?.name ?? 'host'}`;

  const save = (change: (current: HostAgentSettings) => HostAgentSettings) => writeAgentSettings(updateHost(readLatest(), hostId, change));
  // Agentes detectados do catálogo permanecem acessíveis; os ausentes são exibidos separadamente.
  const installed = AGENT_CATALOG.filter((agent) => agent.category !== 'personalizado' && agents[agent.id]?.state === 'installed');
  const catalog = MAIN_AGENTS.filter((agent) => ['claude', 'codex', 'gemini', 'copilot', 'cline', 'mistral-vibe'].includes(agent.id) && agents[agent.id]?.state !== 'installed');
  const agentAuth = useAgentAuth(installed.map((agent) => agent.id), local && isTauriRuntime);
  const auth = agentAuth.auth;
  const missingCount = catalog.length;
  const [customState, setCustomState] = useState<Record<string, HostAgentState>>({});
  const [dialog, setDialog] = useState<{ initial: CustomAgent | null } | null>(null);
  const customKey = host.custom.map((agent) => `${agent.id}:${agent.path ?? agent.executable}`).join('|');
  useEffect(() => {
    let cancelled = false;
    if (!local || !isTauriRuntime) { setCustomState(Object.fromEntries(host.custom.map((agent) => [agent.id, { state: local ? 'missing' : 'unsupported-remote', path: null, version: null } as HostAgentState]))); return; }
    setCustomState(Object.fromEntries(host.custom.map((agent) => [agent.id, { state: 'checking', path: null, version: null } as HostAgentState])));
    for (const agent of host.custom) {
      void probeExecutable(agent.path ?? agent.executable).then((probe) => !cancelled && setCustomState((previous) => ({ ...previous, [agent.id]: probe.found && probe.executable ? { state: 'installed', path: probe.path, version: null } : { state: 'missing', path: null, version: null } }))).catch(() => !cancelled && setCustomState((previous) => ({ ...previous, [agent.id]: { state: 'error', path: null, version: null } })));
    }
    return () => { cancelled = true; };
  }, [local, customKey]);
  const installedIds = new Set([...installed.map((agent) => agent.id), ...host.custom.filter((agent) => customState[agent.id]?.state === 'installed').map((agent) => agent.id)]);
  const resolved = resolveDefaultAgent(host, installedIds);
  const selectable: Array<{ id: string; name: string }> = [
    ...installed.filter((agent) => isEnabled(host, agent.id)).map((agent) => ({ id: agent.id, name: agent.name })),
    ...host.custom.filter((agent) => customState[agent.id]?.state === 'installed' && isEnabled(host, agent.id)).map((agent) => ({ id: agent.id, name: agent.name })),
  ];

  const chooseMode = (agentId: string | null, mode: IndividualMode) => {
    if (mode === 'full') return setConfirmFull({ agentId });
    applyMode(agentId, mode);
  };
  const applyMode = (agentId: string | null, mode: IndividualMode) => {
    if (agentId === null) save((current) => ({ ...current, globalMode: mode as PermissionMode }));
    else save((current) => updateAgent(current, agentId, { mode }));
  };
  const removeCustom = async (agent: CustomAgent) => {
    const ok = await askConfirm({ title: `Remover ${agent.name}?`, description: 'Remove só o cadastro e as configurações deste agente na Cactos. O programa instalado, suas sessões e dados não são alterados.', confirmLabel: 'Remover', destructive: true });
    if (ok) save((current) => removeCustomAgent(current, agent.id));
  };
  return (
    <div className="ag-center">
      <header className="ag-head">
        <div>
          <h2>Agentes de IA</h2>
          <p>Gerencie seus agentes, conexões, comandos e permissões.</p>
        </div>
        <button type="button" className="settings-reset-button" onClick={refresh} disabled={loading}>
          {loading ? <Loader2 size={13} className="fr-spin" aria-hidden /> : <RefreshCw size={13} aria-hidden />} Atualizar agentes
        </button>
      </header>
      {error && <p role="alert" className="cx-form-error">{error}</p>}

      <section className="ag-section" aria-labelledby="ag-host">
        <h3 id="ag-host">Host atual</h3>
        <p className="ag-muted"><strong>{hostName}</strong>. Troque o host no seletor da barra superior das Configurações: agentes, caminhos, comandos e permissões abaixo são só deste host.</p>
        {!local && <p className="ag-muted">Hosts SSH: a detecção remota cobre Claude Code, Codex e Gemini; os demais agentes não são verificados remotamente.</p>}
      </section>

      <section className="ag-section" aria-labelledby="ag-default">
        <h3 id="ag-default">Agente padrão</h3>
        <div className="ag-chips" role="radiogroup" aria-label="Agente padrão">
          <button type="button" role="radio" aria-checked={host.defaultAgent === 'auto'} className="ag-chip" onClick={() => save((current) => ({ ...current, defaultAgent: 'auto' }))}>Automático</button>
          {selectable.map((agent) => (
            <button key={agent.id} type="button" role="radio" aria-checked={host.defaultAgent === agent.id} className="ag-chip" onClick={() => save((current) => ({ ...current, defaultAgent: agent.id }))}>
              <ProviderIcon kind="agent" id={agent.id} size={16} />{agent.name}
            </button>
          ))}
        </div>
        <p className="ag-muted" aria-live="polite">
          {host.defaultAgent === 'auto'
            ? resolved ? `Automático usa o primeiro agente instalado e habilitado da prioridade: hoje, ${resolveDefinition(host, resolved)?.name}.` : 'Automático: nenhum agente instalado e habilitado neste host.'
            : resolved ? `Padrão: ${resolveDefinition(host, resolved)?.name}.` : `${resolveDefinition(host, host.defaultAgent)?.name ?? 'O agente escolhido'} não está instalado/habilitado neste host; nada é iniciado em seu lugar.`}
          {' '}Vale para ações que não indicam um agente e só para novas sessões.
        </p>
      </section>

      <section className="ag-section" aria-labelledby="ag-perm">
        <div className="ag-access-heading">
          <div>
            <h3 id="ag-perm">Permissões dos agentes</h3>
            <p>Escolha como os agentes podem agir nas novas sessões. Configurações individuais continuam tendo prioridade.</p>
          </div>
          <span className={`ag-access-current ag-access-current--${host.globalMode}`} aria-live="polite">
            {host.globalMode === 'full' ? <LockKeyhole size={13} /> : <ShieldCheck size={13} />}
            Atual: {PERMISSION_LABEL[host.globalMode].title}
          </span>
        </div>
        <div className="ag-access-grid" role="radiogroup" aria-label="Permissão global">
          {PERMISSION_MODES.map((mode) => {
            const selected = host.globalMode === mode;
            const Icon = mode === 'own' ? Settings2 : mode === 'ask' ? ShieldCheck : mode === 'auto' ? Zap : LockKeyhole;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-label={PERMISSION_LABEL[mode].title}
                aria-checked={selected}
                className="ag-access-option"
                data-selected={selected || undefined}
                data-danger={mode === 'full' || undefined}
                onClick={() => chooseMode(null, mode)}
              >
                <span className="ag-access-icon"><Icon size={18} aria-hidden /></span>
                <span className="ag-access-content">
                  <span className="ag-access-title">
                    <strong>{PERMISSION_LABEL[mode].title}</strong>
                    {mode === 'ask' && <small>Recomendado</small>}
                  </span>
                  <span>{PERMISSION_LABEL[mode].description}</span>
                </span>
                <span className="ag-access-check" aria-hidden>{selected && <Check size={14} />}</span>
              </button>
            );
          })}
        </div>
        <p className="ag-access-note">A mudança vale somente para novas sessões. Modos não suportados por uma CLI usam as configurações próprias dela.</p>
      </section>

      <section className="ag-section" aria-labelledby="ag-installed">
        {notice && <p role="alert" className="ag-warn">{notice}</p>}
        <h3 id="ag-installed">Agentes instalados <span className="ag-count">{installed.length}</span></h3>
        {installed.length === 0 && <p className="ag-muted">{loading ? 'Detectando agentes…' : 'Nenhum agente instalado foi encontrado neste host.'}</p>}
        <ul className="ag-list" aria-label="Agentes instalados">
          {installed.map((agent) => (
            <InstalledRow
              key={agent.id}
              agent={agent}
              status={agents[agent.id]}
              host={host}
              hostId={hostId}
              local={local}
              isDefault={host.defaultAgent === agent.id}
              open={expanded === agent.id}
              auth={auth[agent.id]}
              onToggleOpen={() => setExpanded(expanded === agent.id ? null : agent.id)}
              onEnabled={(enabled) => {
                if (!local) { save((current) => updateAgent(current, agent.id, { enabled })); return; }
                void setAgentEnabled(hostId, agent.id, enabled).catch((caught) => setNotice(caught instanceof Error ? caught.message : 'Não foi possível salvar a ativação.'));
              }}
              onSetDefault={() => save((current) => ({ ...current, defaultAgent: agent.id }))}
              onMode={(mode) => chooseMode(agent.id, mode)}
              onPatch={(patch) => {
                if (local && patch.executable !== undefined && isTauriRuntime) {
                  const path = patch.executable;
                  const operation = path
                    ? configureEnvironmentItem('local', null, agent.id, path)
                    : clearAgentExecutableOverride(agent.id);
                  void operation.then(() => {
                    save((current) => updateAgent(current, agent.id, patch));
                    refresh();
                  }).catch((caught) => setNotice(caught instanceof Error ? caught.message : 'Não foi possível salvar o executável.'));
                  return;
                }
                save((current) => updateAgent(current, agent.id, patch));
              }}
              onVerify={() => void agentAuth.verify(agent.id)}
              onOpenToLogin={() => {
                if (local && ['claude', 'codex', 'gemini', 'copilot', 'cline', 'mistral-vibe'].includes(agent.id)) { setLogin({ id: agent.id, name: agent.name }); return; }
                const message = openAgentTabNow({ id: agent.id, name: agent.name, path: agents[agent.id].path! });
                if (message) setNotice(message);
              }}
              onLogin={local && ['claude', 'codex', 'gemini', 'copilot', 'cline', 'mistral-vibe'].includes(agent.id) ? () => setLogin({ id: agent.id, name: agent.name }) : onRunAgentLogin && agent.loginArgs && agents[agent.id]?.path ? () => onRunAgentLogin({ id: agent.id, name: agent.name, path: agents[agent.id].path!, args: agent.loginArgs! }) : undefined}
            />
          ))}
        </ul>
      </section>

      <section className="ag-section" aria-labelledby="ag-available">
        <h3 id="ag-available">Agentes disponíveis <span className="ag-count">{catalog.length}</span></h3>
        <p className="ag-muted">{missingCount === 0 ? 'Todos os agentes do catálogo estão instalados neste host.' : 'Principais agentes de IA para programação. A Cactos não executa instaladores: siga as instruções oficiais e use “Atualizar agentes”.'}</p>
        <ul className="ag-list ag-list--compact" aria-label="Agentes disponíveis para instalar">
          {catalog.map((agent) => <AvailableRow key={agent.id} agent={agent} status={agents[agent.id]} />)}
        </ul>
      </section>

      <section className="ag-section" aria-labelledby="ag-custom">
        <div className="ag-section-head">
          <div>
            <h3 id="ag-custom">Seus agentes personalizados <span className="ag-count">{host.custom.length}</span></h3>
            <p className="ag-muted">Não encontrou seu agente? Adicione qualquer ferramenta de IA que possua uma interface de linha de comando compatível.</p>
          </div>
          <button type="button" className="settings-reset-button ag-add" onClick={() => setDialog({ initial: null })}><Plus size={13} aria-hidden /> Adicionar agente personalizado</button>
        </div>
        <ul className="ag-list" aria-label="Agentes personalizados">
          {host.custom.map((agent) => {
            const def = resolveDefinition(host, agent.id)!;
            const status = customState[agent.id] ?? { state: 'checking', path: null, version: null };
            return (
              <InstalledRow
                key={agent.id}
                agent={def}
                status={status}
                host={host}
                hostId={hostId}
                local={local}
                isDefault={host.defaultAgent === agent.id}
                open={expanded === agent.id}
                auth={undefined}
                custom={{ missing: status.state !== 'installed', checking: status.state === 'checking', remote: !local, onEdit: () => setDialog({ initial: agent }), onRemove: () => void removeCustom(agent) }}
                onToggleOpen={() => setExpanded(expanded === agent.id ? null : agent.id)}
                onEnabled={(enabled) => save((current) => updateAgent(current, agent.id, { enabled }))}
                onSetDefault={() => save((current) => ({ ...current, defaultAgent: agent.id }))}
                onMode={(mode) => chooseMode(agent.id, mode)}
                onPatch={() => undefined}
                onVerify={() => undefined}
              />
            );
          })}
        </ul>
        {host.custom.length === 0 && <p className="ag-muted">Nenhum agente personalizado ainda.</p>}
      </section>

      <section className="ag-section" aria-labelledby="ag-adv">
        <h3 id="ag-adv">Configurações avançadas</h3>
        {advancedExtra}
        <div className="ag-adv-row"><div><strong>Restaurar padrões deste host</strong><p className="ag-muted">Remove o agente padrão, os modos, os executáveis e os argumentos personalizados de {hostName}. Nenhuma configuração dos próprios agentes é alterada.</p></div><button type="button" className="settings-reset-button" onClick={() => save(() => defaultHostSettings())}>Restaurar</button></div>
      </section>

      <CustomAgentDialog
        open={dialog !== null}
        hostId={hostId}
        sshConnections={sshConnections}
        initial={dialog?.initial ?? null}
        onCancel={() => setDialog(null)}
        onSave={(agent, targetHost) => {
          writeAgentSettings(updateHost(readLatest(), targetHost, (current) => (current.custom.some((item) => item.id === agent.id) ? updateCustomAgent(current, agent) : addCustomAgent(current, agent))));
          setDialog(null);
        }}
      />
      {login && <AgentLoginTerminal id={login.id} name={login.name} onDone={() => void agentAuth.verify(login.id)} onClose={() => setLogin(null)} />}
      <ConfirmDialog
        open={confirmFull !== null}
        title="Ativar acesso total?"
        description={`${confirmFull?.agentId ? resolveDefinition(host, confirmFull.agentId)?.name : 'Os agentes compatíveis'} poderá ler, criar, alterar e apagar arquivos e executar comandos sem pedir sua confirmação, com as permissões mais amplas que o próprio agente oferece (o agente pode ignorar o sandbox dele). As proteções do sistema operacional continuam valendo. Vale só para novas sessões e você pode voltar atrás aqui a qualquer momento.`}
        confirmLabel="Ativar acesso total"
        destructive
        onConfirm={() => { applyMode(confirmFull?.agentId ?? null, 'full'); setConfirmFull(null); }}
        onCancel={() => setConfirmFull(null)}
      />
    </div>
  );
}

/** Releitura no momento da gravação: dois ajustes seguidos nunca sobrescrevem um ao outro. */
const readLatest = readAgentSettings;

function InstalledRow({ agent, status, host, hostId, local, isDefault, open, auth, custom, onToggleOpen, onEnabled, onSetDefault, onMode, onPatch, onVerify, onLogin, onOpenToLogin }: {
  agent: AgentDefinition; status: HostAgentState; host: HostAgentSettings; hostId: string; local: boolean; isDefault: boolean; open: boolean; auth: AgentAuthView;
  /** Agente personalizado: edição e remoção pelo modal; permissões só "Configurações próprias". */
  custom?: { missing: boolean; checking: boolean; remote: boolean; onEdit: () => void; onRemove: () => void };
  onToggleOpen: () => void; onEnabled: (enabled: boolean) => void; onSetDefault: () => void; onMode: (mode: IndividualMode) => void; onPatch: (patch: { executable?: string; extraArgs?: string }) => void; onVerify: () => void; onLogin?: () => void; onOpenToLogin?: () => void;
}) {
  const enabled = isEnabled(host, agent.id);
  const override = host.agents[agent.id] ?? {};
  const mode = effectiveMode(host, agent);
  const [executable, setExecutable] = useState(override.executable ?? '');
  const [extra, setExtra] = useState(override.extraArgs ?? '');
  const executableError = executable.trim() !== '' && !validExecutable(executable.trim());
  const extraError = parseExtraArgs(extra).invalid;
  const command = (() => { try { return buildAgentCommand(agent.id, host, status.path, desktopOs === 'windows' ? 'powershell' : 'posix'); } catch { return null; } })();
  const authText = auth === 'checking' ? 'Verificando…' : auth === 'authenticated' ? 'Login confirmado pelo comando oficial' : auth === 'not-confirmed' ? 'Login não confirmado (entre com “Conectar conta”)' : auth === 'unsupported' ? 'Esta CLI não tem comando de status; autentique-se na primeira execução' : 'Autenticação não verificada';
  return (
    <li className="ag-row" data-enabled={enabled || undefined}>
      <div className="ag-row-main">
        <ProviderIcon kind="agent" id={agent.id} size={30} />
        <div className="ag-row-copy">
          <strong>{agent.name} {TERMINAL_ONLY_AGENT_IDS.includes(agent.id) && <Badge>Terminal</Badge>}{isDefault && <Badge tone="success">Padrão</Badge>}{custom ? (custom.checking ? <Badge>Verificando…</Badge> : custom.remote ? <Badge>Host SSH</Badge> : custom.missing ? <Badge tone="warning">Executável não encontrado</Badge> : <Badge tone="success">Instalado</Badge>) : <Badge tone="success">Instalado</Badge>}{local && <LoginBadge agentId={agent.id} view={auth} />}</strong>
          <span className="ag-muted"><code>{agent.executable}</code>{status.version ? ` · ${status.version}` : ''} · {custom ? 'Configurações próprias' : PERMISSION_LABEL[mode.applied].title}{!custom && mode.downgraded ? ' (modo escolhido não suportado)' : ''}</span>
        </div>
        <div className="ag-row-actions">
          {local && auth !== 'authenticated' && auth !== 'checking' && (onLogin || onOpenToLogin) && <button type="button" className="settings-reset-button ag-login-button" onClick={onLogin ?? onOpenToLogin} title={onLogin ? 'Abre o login oficial do agente; o navegador abre para você entrar' : 'Abre o agente para você entrar (o navegador abre se ele pedir)'}><LogIn size={12} aria-hidden /> Logar</button>}
          <button type="button" className="settings-reset-button" disabled={!enabled || isDefault} onClick={onSetDefault}>Definir padrão</button>
          <span className="ag-row-sep" aria-hidden />
          <Switch checked={enabled} onChange={onEnabled} label={`${enabled ? 'Desativar' : 'Ativar'} ${agent.name}`} />
          <button type="button" className="ag-expand" aria-expanded={open} aria-label={`Configurar ${agent.name}`} title="Configurar permissões" onClick={onToggleOpen}><ChevronDown size={15} aria-hidden data-open={open} /></button>
        </div>
      </div>
      {open && (
        <div className="ag-details">
          <dl className="ag-kv">
            <dt>Host</dt><dd>{local ? 'Computador local' : hostId}</dd>
            <dt>Caminho detectado</dt><dd><code title={status.path ?? undefined}>{status.path ?? 'não informado'}</code></dd>
            <dt>Versão</dt><dd>{status.version ?? 'não informada'}</dd>
            <dt>Autenticação</dt><dd>{authText}</dd>
          </dl>
          <div className="ag-field">
            <span className="ag-field-heading">Permissão deste agente</span>
            <div className="ag-individual-permissions" role="radiogroup" aria-label={`Permissão de ${agent.name}`}>
              {(['global', ...PERMISSION_MODES] as IndividualMode[]).map((item) => {
                const selected = (override.mode ?? 'global') === item;
                const supported = item === 'global' || modeSupported(agent, item);
                const title = item === 'global' ? 'Usar global' : PERMISSION_LABEL[item].title;
                const description = item === 'global'
                  ? `Segue a permissão global: ${PERMISSION_LABEL[host.globalMode].title}.`
                  : PERMISSION_LABEL[item].description;
                const Icon = item === 'global' ? Settings2 : item === 'ask' ? ShieldCheck : item === 'auto' ? Zap : LockKeyhole;
                return <button key={item} type="button" role="radio" aria-label={title} aria-checked={selected} disabled={!supported} className="ag-individual-permission" data-selected={selected || undefined} data-danger={item === 'full' || undefined} onClick={() => onMode(item)}>
                  <span className="ag-individual-permission-icon"><Icon size={15} aria-hidden /></span>
                  <span className="ag-individual-permission-copy"><strong>{title}</strong><small>{supported ? description : `${agent.name} não oferece este modo.`}</small></span>
                  <span className="ag-individual-permission-check" aria-hidden>{selected && <Check size={14} />}</span>
                </button>;
              })}
            </div>
          </div>
          <p className="ag-muted">Modo efetivo: <strong>{PERMISSION_LABEL[mode.applied].title}</strong> ({mode.source === 'individual' ? 'individual' : 'global'}). {agent.modes[mode.applied]?.note ?? ''}</p>
          {custom ? (
            <p className="ag-muted">Este agente utiliza suas próprias configurações de permissão.</p>
          ) : (<>
          <label className="ag-field">Executável personalizado
            <input aria-label={`Executável personalizado de ${agent.name}`} placeholder={status.path ?? agent.executable} value={executable} onChange={(event) => setExecutable(event.target.value)} onBlur={() => !executableError && executable.trim() !== (override.executable ?? '') && onPatch({ executable: executable.trim() })} spellCheck={false} />
          </label>
          {executableError && <p role="alert" className="cx-form-error">Caminho inválido (sem quebras de linha ou caracteres de controle).</p>}
          <label className="ag-field">Argumentos adicionais
            <input aria-label={`Argumentos adicionais de ${agent.name}`} placeholder="--model sonnet" value={extra} onChange={(event) => setExtra(event.target.value)} onBlur={() => extraError.length === 0 && extra.trim() !== (override.extraArgs ?? '') && onPatch({ extraArgs: extra.trim() })} spellCheck={false} />
          </label>
          {extraError.length > 0 && <p role="alert" className="cx-form-error">Argumento não permitido: {extraError.join(' ')}. Use apenas letras, números e . _ : = / @ + , -</p>}
          </>)}
          <div className="ag-command">
            <span className="ag-muted">Comando efetivo (executável e argumentos separados; nada é executado ao visualizar)</span>
            <code aria-label={`Comando efetivo de ${agent.name}`}>{command?.preview ?? '—'}</code>
            {command?.warnings.map((warning) => <p key={warning} className="ag-warn">{warning}</p>)}
          </div>
          <div className="ag-actions">
            {custom && <button type="button" className="settings-reset-button" onClick={custom.onEdit}><Pencil size={12} aria-hidden /> Editar</button>}
            {custom && <button type="button" className="settings-reset-button" onClick={custom.onRemove}><Trash2 size={12} aria-hidden /> Remover</button>}
            {local && isTauriRuntime && agent.statusArgs && <button type="button" className="settings-reset-button" onClick={onVerify} disabled={auth === 'checking'}>Verificar login</button>}
            {local && onLogin && <button type="button" className="settings-reset-button" onClick={onLogin}>Conectar conta</button>}
            <button type="button" className="settings-reset-button" onClick={() => void openAppLink(agent.docsUrl)}><ExternalLink size={12} aria-hidden /> Documentação</button>
          </div>
        </div>
      )}
    </li>
  );
}

function AvailableRow({ agent, status }: { agent: AgentDefinition; status: HostAgentState | undefined }) {
  const supported = agent.os.includes(currentOs);
  const installed = status?.state === 'installed';
  const command = installed ? null : (agent.install.find((method) => method.command)?.command ?? null);
  return (
    <li className="ag-row ag-row--compact">
      <div className="ag-row-main">
        <ProviderIcon kind="agent" id={agent.id} size={30} />
        <div className="ag-row-copy">
          <strong>{agent.name} <span className="ag-vendor">{agent.vendor}</span>{TERMINAL_ONLY_AGENT_IDS.includes(agent.id) && <Badge>Terminal</Badge>}{installed && <Badge tone="success">Instalado</Badge>}{status?.state === 'checking' && <Badge>Verificando…</Badge>}{status?.state === 'error' && <Badge tone="warning">Erro na detecção</Badge>}{status?.state === 'unsupported-remote' && <Badge>Sem detecção remota</Badge>}</strong>
          <span className="ag-muted">{agent.description} · {agent.os.map((os) => OS_LABEL[os]).join(', ')}{supported ? '' : ' (indisponível neste sistema)'}</span>
          {command && (
            <span className="ag-install"><code>{command}</code>
              <button type="button" className="ag-icon-button" aria-label={`Copiar comando de instalação de ${agent.name}`} title="Copiar comando" onClick={() => void navigator.clipboard?.writeText(command)}><Copy size={12} aria-hidden /></button>
            </span>
          )}
          {!installed && !agent.verified && <span className="ag-muted ag-note">Permissões: este agente usa as configurações dele.</span>}
        </div>
        <button type="button" className="settings-reset-button" onClick={() => void openAppLink(agent.docsUrl)}><ExternalLink size={12} aria-hidden /> {installed ? 'Documentação' : 'Ver instruções'}</button>
      </div>
    </li>
  );
}

function LoginBadge({ agentId, view }: { agentId: string; view: AgentAuthView }) {
  const label = authLabel(agentId, view);
  return <Badge tone={label.tone === 'ok' ? 'success' : label.tone === 'warn' ? 'warning' : undefined}>{label.text}</Badge>;
}
