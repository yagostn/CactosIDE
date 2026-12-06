import { memo, useEffect, useMemo, useState } from 'react';
import { Bot, ChevronDown, Plus, RefreshCw, Settings2 } from 'lucide-react';
import type { AgentSessionRecord, Project, SshConnection } from '@cactos-ide/shared-types';
import { agentLogo, basename, projectHostId } from '../../lib/agent-meta';
import { addCustomAgent, readAgentSettings, removeCustomAgent, updateHost, writeAgentSettings } from '../../lib/agent-settings';
import { CAPABILITY_ROWS, capabilitiesFor } from '../../lib/agent-monitor/providers';
import { formatRenewal, sessionWorkspace, windowTitle } from '../../lib/agent-monitor/activity';
import { externalMonitoringEnabled, readUsageHistory, samplesInRange, subscribeMonitor, writeMonitorPrefs, type UsageSample } from '../../lib/agent-monitor/history';
import { checkAgentAuth, isTauriRuntime, listSshConnections, stopAgentSession, type AgentAuthState } from '../../lib/runtime';
import { agentStatusKind } from '../../lib/workspace-options';
import { useAgentStatuses } from '../status-bar/use-agent-statuses';
import { CONSENT_AGENTS, setUsageConsent, useUsageConsent, type ConsentAgent } from '../status-bar/usage-consent';
import { CustomAgentDialog } from '../settings/CustomAgentDialog';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { useAgentMonitor, type MonitorCard, type SignalMark } from './use-agent-monitor';
import { useAgentAuth } from './use-agent-auth';
import { clampPercent, clock, displayState, displayText, freshness, shortWindow, summarize, usageTone, type Freshness } from '../../lib/agent-monitor/presentation';

type Props = { project: Project | null; sessions: AgentSessionRecord[]; onOpenSettings: () => void };
type RangeKey = '24h' | '7d' | '30d' | 'custom';
type DetailTab = 'overview' | 'usage' | 'activity' | 'settings';

const RANGE_MS: Record<Exclude<RangeKey, 'custom'>, number> = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 };

export function AgentUsagePanel({ project, sessions, onOpenSettings }: Props) {
  const { statuses, loading, error, checkedAt, refresh } = useAgentStatuses(project, sessions);
  const monitor = useAgentMonitor(project, sessions, statuses, true);
  const claudeConsent = useUsageConsent('claude');
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const [ssh, setSsh] = useState<SshConnection[]>([]);
  const [confirmStop, setConfirmStop] = useState<AgentSessionRecord | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const hostId = project ? projectHostId(project.path) : 'local';
  const visible = monitor.cards.filter((card) => card.status.installed || card.status.runningSessions > 0 || card.custom);
  const summary = summarize(monitor.cards.map((card) => ({ installed: card.status.installed, custom: card.custom, state: card.activity.state, hasUsage: (card.status.quota?.windows.length ?? 0) > 0 })));
  const remote = project?.path.startsWith('ssh://') ?? false;
  const authIds = visible.filter((card) => card.status.installed && capabilitiesFor(card.status.id).auth === 'suportado').map((card) => card.status.id);
  const { auth, recheck: recheckAuth } = useAgentAuth(authIds, !remote);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const syncedAt = Math.max(checkedAt ?? 0, monitor.scan.observedAt ? monitor.scan.observedAt * 1000 : 0);

  useEffect(() => {
    if (!adding || !isTauriRuntime) return;
    void listSshConnections().then(setSsh).catch(() => setSsh([]));
  }, [adding]);

  return (
    <section className="cx-agent-usage-panel" aria-label="Agentes e consumo">
      <header className="cx-agent-usage-head">
        <div className="cx-ag-title">
          <h2>Agentes</h2>
          <p>Atividade e consumo em tempo real</p>
        </div>
        <div className="cx-agent-usage-actions">
          <button type="button" className="cx-agent-usage-icon-button" aria-label="Atualizar agentes" title="Atualizar" onClick={() => { void refresh(); monitor.refreshScan(); recheckAuth(); }} disabled={loading}><RefreshCw size={15} aria-hidden className={loading ? 'cx-spin' : undefined} /></button>
          <button type="button" className="cx-agent-usage-icon-button" aria-label="Adicionar agente" title="Adicionar agente" onClick={() => setAdding(true)}><Plus size={15} aria-hidden /></button>
          <button type="button" className="cx-agent-usage-icon-button" aria-label="Configurações dos agentes" aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu((open) => !open)}><Settings2 size={15} aria-hidden /></button>
          {menu && (
            <div className="cx-agent-usage-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => { setMenu(false); onOpenSettings(); }}>Abrir configurações de agentes</button>
              <button type="button" role="menuitem" onClick={() => writeMonitorPrefs({ ...monitor.prefs, retentionDays: monitor.prefs.retentionDays === 30 ? 7 : 30 })}>Retenção do histórico: {monitor.prefs.retentionDays} dias</button>
              <button type="button" role="menuitem" onClick={() => writeMonitorPrefs({ ...monitor.prefs, scanIntervalMs: monitor.prefs.scanIntervalMs === 30_000 ? 60_000 : monitor.prefs.scanIntervalMs === 60_000 ? 15_000 : 30_000 })}>Intervalo de leitura: {monitor.prefs.scanIntervalMs / 1000}s</button>
            </div>
          )}
        </div>
      </header>
      <p className="cx-ag-summary" aria-live="polite">
        <span>{summary.detected} {summary.detected === 1 ? 'detectado' : 'detectados'}</span>
        <i aria-hidden />
        <span>{summary.running} em execução</span>
        <i aria-hidden />
        <span>{summary.withUsage} com consumo</span>
        <small>{offline ? 'Offline · últimas leituras' : syncedAt ? `Atualizado às ${clock(syncedAt)}` : loading ? 'Atualizando…' : 'Aguardando verificação'}</small>
      </p>
      {error && <p className="cx-agent-usage-error" role="alert">{error}</p>}
      {monitor.scan.reason && <p className="cx-agent-usage-note">{monitor.scan.reason}</p>}
      <div className="cx-agent-usage-list">
        {loading && visible.length === 0 && [0, 1, 2].map((item) => <div key={item} className="cx-agent-usage-skeleton" aria-hidden />)}
        {visible.map((card) => (
          <AgentCard
            key={card.status.id}
            card={card}
            auth={auth[card.status.id] ?? null}
            open={selected === card.status.id}
            consentRequired={(CONSENT_AGENTS as readonly string[]).includes(card.status.id) && !claudeConsent}
            consentGranted={(CONSENT_AGENTS as readonly string[]).includes(card.status.id) && claudeConsent}
            now={monitor.now}
            sessions={sessions}
            projectPath={project?.path ?? null}
            signals={monitor.signals[card.status.id] ?? []}
            externalEnabled={externalMonitoringEnabled(monitor.prefs, card.status.id)}
            onToggle={() => setSelected((current) => current === card.status.id ? null : card.status.id)}
            onConsent={(granted) => { setUsageConsent(card.status.id as ConsentAgent, granted); void refresh(); }}
            onExternal={(enabled) => writeMonitorPrefs({ ...monitor.prefs, external: { ...monitor.prefs.external, [card.status.id]: enabled } })}
            onStop={(session) => setConfirmStop(session)}
            onRemove={() => setConfirmRemove(card.status.id)}
          />
        ))}
        {!loading && visible.length === 0 && <div className="cx-agent-usage-empty"><Bot size={22} aria-hidden /><strong>Nenhum agente detectado</strong><span>Instale uma CLI ou adicione um agente personalizado.</span></div>}
      </div>
      <CustomAgentDialog
        open={adding}
        hostId={hostId}
        sshConnections={ssh}
        initial={null}
        onCancel={() => setAdding(false)}
        onSave={(agent, targetHost) => {
          writeAgentSettings(updateHost(readAgentSettings(), targetHost, (current) => addCustomAgent(current, agent)));
          setAdding(false);
        }}
      />
      <ConfirmDialog
        open={confirmStop !== null}
        title="Encerrar sessão da Cactos?"
        description="Isso interrompe apenas a sessão iniciada pela IDE. Processos abertos fora da Cactos não são alterados."
        confirmLabel="Encerrar sessão"
        destructive
        onConfirm={() => {
          if (confirmStop) void stopAgentSession(confirmStop.projectPath, confirmStop.id);
          setConfirmStop(null);
        }}
        onCancel={() => setConfirmStop(null)}
      />
      <ConfirmDialog
        open={confirmRemove !== null}
        title="Remover agente personalizado?"
        description="O cadastro sai deste host. O programa instalado no computador permanece."
        confirmLabel="Remover cadastro"
        destructive
        onConfirm={() => {
          if (confirmRemove) writeAgentSettings(updateHost(readAgentSettings(), hostId, (current) => removeCustomAgent(current, confirmRemove)));
          setConfirmRemove(null);
          setSelected(null);
        }}
        onCancel={() => setConfirmRemove(null)}
      />
    </section>
  );
}

const AgentCard = memo(function AgentCard({ card, auth, open, consentRequired, consentGranted, now, sessions, projectPath, signals, externalEnabled, onToggle, onConsent, onExternal, onStop, onRemove }: {
  card: MonitorCard;
  auth: AgentAuthState | null;
  open: boolean;
  consentRequired: boolean;
  consentGranted: boolean;
  now: number;
  sessions: AgentSessionRecord[];
  projectPath: string | null;
  signals: SignalMark[];
  externalEnabled: boolean;
  onToggle: () => void;
  onConsent: (granted: boolean) => void;
  onExternal: (enabled: boolean) => void;
  onStop: (session: AgentSessionRecord) => void;
  onRemove: () => void;
}) {
  const { status, activity } = card;
  const view = displayState({ installed: status.installed, activity, auth });
  const windows = status.quota?.windows ?? [];
  const fresh = freshness(status.quota?.fetchedAt, now);
  const logo = agentLogo(status.id);
  const own = sessions.filter((session) => session.agentId === status.id);
  const text = displayText(view);
  return (
    <article className="cx-ag" data-state={view.key} data-tone={view.tone} data-open={open || undefined}>
      <button type="button" className="cx-ag-row" aria-expanded={open} onClick={onToggle}>
        <span className={`cx-ag-logo${logo ? ' cx-agent-logo-bare' : ''}`}>{logo ? <img src={logo} alt="" /> : <Bot size={16} aria-hidden />}</span>
        <span className="cx-ag-main">
          <strong title={status.name}>{status.name}</strong>
          <span className="cx-ag-chip" data-tone={view.tone} title={activity.detail || text}>
            <i data-pulse={activity.pulse || undefined} aria-hidden />{text}
          </span>
        </span>
        <ChevronDown size={14} className="cx-ag-chev" aria-hidden />
      </button>
      <div className="cx-ag-meta">
        {windows.length > 0 ? (
          <span className="cx-ag-usage" data-stale={fresh.stale || undefined}>
            {windows.map((window) => `${shortWindow(window.label)}: ${clampPercent(window.usedPercent)}% usado`).join(' · ')}
            {fresh.stale && <em title="Última leitura bem-sucedida; a fonte não respondeu desde então">desatualizado{fresh.at ? ` · ${clock(fresh.at)}` : ''}</em>}
          </span>
        ) : (
          <span className="cx-ag-usage" data-none>
            {consentRequired ? 'Consumo desativado' : 'Consumo indisponível'}
            {consentRequired && <button type="button" className="cx-ag-link" onClick={() => onConsent(true)}>Ativar consumo</button>}
          </span>
        )}
      </div>
      {windows.length > 0 && (
        <div className="cx-ag-bars">
          {windows.map((window, index) => {
            const percent = clampPercent(window.usedPercent);
            return (
              <span key={`${window.label}:${index}`} className="cx-ag-bar" role="progressbar" aria-label={`${status.name}: ${window.label}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} data-tone={usageTone(percent)} data-stale={fresh.stale || undefined} title={`${windowTitle(window.label)}: ${percent}% usado`}>
                <i style={{ width: `${percent}%` }} />
              </span>
            );
          })}
        </div>
      )}
      {open && (
        <div className="cx-ag-detail">
          <UsageDetail card={card} now={now} fresh={fresh} consentRequired={consentRequired} consentGranted={consentGranted} onConsent={onConsent} />
          <AgentDetail card={card} auth={auth} now={now} sessions={own} projectPath={projectPath} signals={signals} externalEnabled={externalEnabled} onExternal={onExternal} onStop={onStop} onRemove={onRemove} />
        </div>
      )}
    </article>
  );
}, (prev, next) => prev.card.signature === next.card.signature && prev.auth === next.auth && prev.open === next.open && prev.consentRequired === next.consentRequired && prev.consentGranted === next.consentGranted && prev.externalEnabled === next.externalEnabled && prev.now === next.now && prev.signals === next.signals && prev.sessions === next.sessions);

/** Janelas de consumo completas (uso, disponibilidade, renovação), fonte e horário da leitura: só aparecem ao expandir. */
function UsageDetail({ card, now, fresh, consentRequired, consentGranted, onConsent }: { card: MonitorCard; now: number; fresh: Freshness; consentRequired: boolean; consentGranted: boolean; onConsent: (granted: boolean) => void }) {
  const quota = card.status.quota;
  if (!quota?.windows.length) {
    return (
      <div className="cx-ag-unavail">
        <strong>{consentRequired ? 'Consumo desativado' : 'Consumo indisponível'}</strong>
        <span>{consentRequired ? 'Para consultar o uso, a Cactos lê a credencial local da CLI e acessa a API do provedor. No macOS, o Keychain pode pedir autorização. A credencial não é salva pela IDE nem enviada a terceiros.' : (card.status.quotaNote ?? 'Dados não disponibilizados pelo provedor.')}</span>
        {consentRequired && <button type="button" className="cx-ag-link" onClick={() => onConsent(true)}>Ativar consumo</button>}
        {consentGranted && <button type="button" className="cx-ag-link" onClick={() => onConsent(false)}>Desativar consumo</button>}
      </div>
    );
  }
  return (
    <div className="cx-ag-windows">
      {quota.windows.map((window, index) => {
        const percent = clampPercent(window.usedPercent);
        const renewal = window.resetsAt ? formatRenewal(window.resetsAt, now) : null;
        return (
          <div key={`${window.label}:${index}`} className="cx-ag-window">
            <div><span>{windowTitle(window.label)}</span><strong>{percent}% usado</strong></div>
            <span className="cx-ag-bar" data-tone={usageTone(percent)} data-stale={fresh.stale || undefined} aria-hidden><i style={{ width: `${percent}%` }} /></span>
            <small>{100 - percent}% disponível{renewal ? ` · renova em ${renewal}` : ''}</small>
          </div>
        );
      })}
      <p className="cx-ag-source" title={quota.source}>
        Fonte: {quota.source}{fresh.at ? ` · última leitura ${new Date(fresh.at).toLocaleString('pt-BR')}` : ''}{fresh.stale ? ' · desatualizado' : ''}
      </p>
      {consentGranted && <button type="button" className="cx-ag-link" onClick={() => onConsent(false)}>Desativar consumo</button>}
    </div>
  );
}

function AgentDetail({ card, auth: knownAuth, now, sessions, projectPath, signals, externalEnabled, onExternal, onStop, onRemove }: {
  card: MonitorCard;
  auth: AgentAuthState | null;
  now: number;
  sessions: AgentSessionRecord[];
  projectPath: string | null;
  signals: SignalMark[];
  externalEnabled: boolean;
  onExternal: (enabled: boolean) => void;
  onStop: (session: AgentSessionRecord) => void;
  onRemove: () => void;
}) {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [auth, setAuth] = useState<string | null>(null);
  const shownAuth = auth ?? knownAuth;
  const [authError, setAuthError] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>('7d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [history, setHistory] = useState(readUsageHistory);
  useEffect(() => subscribeMonitor(() => setHistory(readUsageHistory())), []);
  const capabilities = capabilitiesFor(card.status.id);
  const bounds = useMemo(() => {
    if (range === 'custom') {
      const start = Date.parse(from);
      const end = Date.parse(to);
      return { from: Number.isFinite(start) ? start : 0, to: Number.isFinite(end) ? end + 86_400_000 - 1 : now };
    }
    return { from: now - RANGE_MS[range], to: now };
  }, [range, from, to, now]);
  const samples = samplesInRange(history.samples[card.status.id], bounds.from, bounds.to);
  const running = sessions.filter((session) => agentStatusKind(session.status) === 'running' && sessionWorkspace(session.projectPath, projectPath) !== 'other');
  return (
    <div className="cx-agent-usage-detail">
      <div className="cx-agent-usage-tabs" role="tablist" aria-label={`Detalhes de ${card.status.name}`}>
        {([['overview', 'Visão geral'], ['usage', 'Consumo'], ['activity', 'Atividade'], ['settings', 'Ajustes']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === 'overview' && (
        <dl className="cx-agent-usage-facts">
          <div><dt>Provedor</dt><dd>{card.status.provider}</dd></div>
          <div><dt>Versão</dt><dd>{card.status.version ?? 'Não informada'}</dd></div>
          <div><dt>Estado</dt><dd>{card.activity.label}</dd></div>
          <div><dt>Ambiente</dt><dd>{projectPath?.startsWith('ssh://') ? 'SSH' : 'Local'}</dd></div>
          <div><dt>Executável</dt><dd title={card.executable}>{card.executable}</dd></div>
          <div><dt>Origem da execução</dt><dd title={card.activity.detail}>{card.activity.state === 'running' ? card.activity.detail : 'Sem execução'}</dd></div>
          <div><dt>Autenticação</dt><dd>{shownAuth === 'authenticated' ? 'Confirmada' : shownAuth === 'not-confirmed' ? 'Não confirmada' : shownAuth === 'unsupported' ? 'Sem comando de status' : 'Não verificada'}</dd></div>
        </dl>
      )}
      {tab === 'overview' && <button type="button" className="cx-agent-usage-revoke" onClick={() => { setAuthError(null); void checkAgentAuth(card.status.id).then(setAuth).catch((caught: unknown) => setAuthError(caught instanceof Error ? caught.message : 'Não foi possível verificar o login.')); }}>Verificar login</button>}
      {tab === 'overview' && authError && <p className="cx-agent-usage-error" role="alert">{authError}</p>}
      {tab === 'usage' && (
        <div className="cx-agent-usage-block">
          <UsageFacts card={card} />
          <div className="cx-agent-usage-tabs" aria-label="Período do histórico">
            {([['24h', '24 horas'], ['7d', '7 dias'], ['30d', '30 dias'], ['custom', 'Período']] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={range === id} onClick={() => setRange(id)}>{label}</button>
            ))}
          </div>
          {range === 'custom' && (
            <div className="cx-agent-usage-range">
              <label>De <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
              <label>Até <input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
            </div>
          )}
          <UsageChart samples={samples} />
          <p className="cx-agent-usage-source">O histórico começa na primeira leitura desta instalação. Períodos anteriores não são reconstruídos.</p>
        </div>
      )}
      {tab === 'activity' && (
        <div className="cx-agent-usage-block">
          <p className="cx-agent-usage-source">{card.activity.detail}</p>
          {running.length === 0 && <p className="cx-agent-usage-source">Nenhuma sessão em execução neste workspace.</p>}
          <ul className="cx-agent-usage-sessions">
            {sessions.slice(0, 6).map((session) => {
              const scope = sessionWorkspace(session.projectPath, projectPath);
              const started = Date.parse(session.startedAt);
              const elapsed = Number.isFinite(started) ? formatRenewal(new Date(now).toISOString(), started) : null;
              return (
                <li key={session.id}>
                  <span>{agentStatusKind(session.status) === 'running' ? 'Em execução' : session.status}</span>
                  <small>{scope === 'other' ? `Outro workspace · ${basename(session.projectPath)}` : scope === 'current' ? 'Este workspace' : basename(session.projectPath)}{elapsed ? ` · ${elapsed}` : ''}</small>
                  {agentStatusKind(session.status) === 'running' && scope !== 'other' && <button type="button" onClick={() => onStop(session)}>Encerrar</button>}
                </li>
              );
            })}
          </ul>
          <p className="cx-agent-usage-source">Sinais recentes da IDE</p>
          {signals.length === 0 ? <p className="cx-agent-usage-source">Nenhum sinal recebido ainda.</p> : (
            <ul className="cx-agent-usage-sessions">{signals.map((signal) => <li key={`${signal.at}:${signal.signal}`}><span>{signal.signal}</span><small>{new Date(signal.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small></li>)}</ul>
          )}
        </div>
      )}
      {tab === 'settings' && (
        <div className="cx-agent-usage-block">
          <label className="cx-agent-usage-check"><input type="checkbox" checked={externalEnabled} onChange={(event) => onExternal(event.target.checked)} /> Monitorar processos locais deste agente</label>
          <p className="cx-agent-usage-source">A leitura usa só o nome do executável. Prompts, arquivos e credenciais não entram nessa verificação. Desligar vale só para a atividade externa.</p>
          <table className="cx-agent-usage-capabilities">
            <caption>Capacidades declaradas</caption>
            <tbody>
              {CAPABILITY_ROWS.map((row) => <tr key={row.key}><th scope="row">{row.label}</th><td>{capabilities[row.key] === 'suportado' ? 'Suportado' : capabilities[row.key] === 'parcial' ? 'Parcial' : 'Indisponível'}</td></tr>)}
            </tbody>
          </table>
          <p className="cx-agent-usage-source">{capabilities.note}</p>
          {card.custom && <button type="button" className="cx-agent-usage-revoke" onClick={onRemove}>Remover cadastro</button>}
        </div>
      )}
    </div>
  );
}

function UsageFacts({ card }: { card: MonitorCard }) {
  const meters = card.status.quota?.meters;
  if (!card.status.quota?.windows.length) return <p className="cx-agent-usage-source">Dados não disponibilizados pelo provedor.</p>;
  return (
    <div>
      <p className="cx-agent-usage-source">Limites da conta, conforme a fonte indicada no cartão. Não são estimados pela IDE.</p>
      {meters ? (
        <p className="cx-agent-usage-source">
          Tokens da sessão local mais recente
          {meters.totalTokens !== null ? `: ${meters.totalTokens.toLocaleString('pt-BR')} no total` : ''}
          {meters.inputTokens !== null ? ` · entrada ${meters.inputTokens.toLocaleString('pt-BR')}` : ''}
          {meters.outputTokens !== null ? ` · saída ${meters.outputTokens.toLocaleString('pt-BR')}` : ''}
          {meters.cachedInputTokens !== null ? ` · cache ${meters.cachedInputTokens.toLocaleString('pt-BR')}` : ''}.
          {' '}Isso não é o consumo global da conta.
        </p>
      ) : <p className="cx-agent-usage-source">Tokens, créditos e custo: dados não disponibilizados pelo provedor.</p>}
    </div>
  );
}

function UsageChart({ samples }: { samples: UsageSample[] }) {
  if (samples.length === 0) return <p className="cx-agent-usage-source">Nenhum histórico coletado neste período.</p>;
  const values = samples.map((sample) => sample.windows[0]?.usedPercent ?? 0);
  const width = 240;
  const height = 64;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const points = values.map((value, index) => {
    const x = samples.length === 1 ? width / 2 : (index / (samples.length - 1)) * width;
    const y = max === min ? height / 2 : height - ((value - min) / (max - min)) * (height - 8) - 4;
    return `${x},${y}`;
  }).join(' ');
  return (
    <svg className="cx-agent-usage-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Histórico coletado: ${samples.length} ${samples.length === 1 ? 'leitura' : 'leituras'}, entre ${Math.round(min)}% e ${Math.round(max)}% na primeira janela.`}>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
